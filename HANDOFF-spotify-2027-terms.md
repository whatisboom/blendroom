# Handoff: Spotify developer platform changes (effective Jan 7, 2027)

Written Dec 27, 2026. This is a starting point for the next Claude Code session. Read it, then read `CLAUDE.md`, `feedback.md` and `implementation.md` before changing code.

Tracking issue: #1

## Goal for the next session

Run blendroom **locally in Docker on the home network** and test it against on-network Spotify Connect devices (TV, stereo). The point is to find out whether the concept works and whether the blending algorithm makes a good queue. Public hosting and the Business tier come later, if at all.

Personal tier is enough for this: the owner plus up to 5 testers, each added in the Developer Dashboard under User Management.

The tiers page says only the owner needs Premium ("The app owner needs Spotify Premium"). That fits blendroom, because playback runs on the owner's account and guests only sign in so the app can read their top items. Spotify's Feb 6, 2026 post was vaguer: "Development Mode use will require a Spotify Premium account." If a free-account tester is turned away at sign-in, that wording is the likely reason.

## TL;DR

- Spotify replaced Development Mode / Extended Quota with **Personal / Business / Partner** tiers. The new Developer Terms and Developer Policy bind existing apps from **Jan 7, 2027**.
- **Personal** (the old Development Mode): the app owner plus up to 5 users, and the owner needs Premium. That caps blendroom at a 6-person party.
- **Business** (the old Extended Quota): the 250K MAU minimum is gone. You still need a registered business, Know Your Business verification and approval of the integration.
- blendroom's queue engine calls **Get Artist's Top Tracks**, which Spotify's February 2026 changelog lists as removed. Search is capped at `limit=10`.
- Product direction: blendroom stays a **free passion project**. It won't charge users, because the policy forbids commercial use of apps that control playback. Candidate tracks should come from what participants pick in the UI, not from Artist Top Tracks.

## Platform changes that affect this repo

### Tiers (Dec 8, 2026 announcement)

| Tier | Users | Requirements |
|---|---|---|
| Personal | Owner + 5 added in User Management | Owner has Spotify Premium. One Personal Client ID per developer. |
| Business | All Spotify users | Registered business, KYB verification, integration approval. Pending Extended Quota applications must reapply. |
| Partner | — | Strategic deals with large companies. |

Check the app's current tier in the Developer Dashboard (app overview, "Web API tier").

### Web API changes

From the February 2026 changelog:

- **Removed:** `GET /artists/{id}/top-tracks`.
- **Search:** `limit` max is now 10 (was 50), and the default is 5 (was 20).
- **Artist object:** `followers` and `popularity` removed.
- **User object:** `country`, `email`, `explicit_content`, `followers` and `product` removed.
- `GET /me/top/{type}` and the Player endpoints (playback, queue, devices) are still listed as available.
- Spotify postponed the endpoint restrictions for Development Mode apps created before Feb 11, 2026 and hasn't announced a new date. An older Client ID may still work today. Don't rely on it.

From the December 2026 changelog:

- Personal tier gets back the "Get Several" endpoints (`/tracks`, `/artists`, `/albums`, etc.).
- Search gained an optional `best_match` parameter.

Neither changelog says anything about artist `genres` or audio features. Treat both as unreliable.

### Developer Policy (effective Jan 7, 2027): lines that touch blendroom

- **III.4:** "Do not create any product or service which includes any non-interactive internet webcasting service." The example given is an app that "plays content from a single source to several simultaneous listeners." blendroom is interactive (votes, likes, DJ reorder), but describe it that way in any application.
- **III.5:** "Do not create any product or service which is integrated with streams or any other content from another service." This rules out cross-service blending (YouTube, Apple Music, etc.).
- **III.10:** No products "targeted for use by businesses." This rules out a bar or venue version.
- **III.11:** No products that "mimic, or replicate or attempt to replace a core user experience of Spotify." This is a risk because of Spotify Jam.
- **III.13:** "Do not analyze the Spotify Content or the Spotify Service for any purpose," including "building profiles of users." This is the main risk to taste blending.
- **IV.2:** "commercial uses are not permitted" for Streaming SDAs, including "any e-commerce (e.g., in-app payment or monetization)." No host fee, no ads.

### Developer Terms: data handling

- **IV.3.1.a:** "you may not create persistent copies of, store, aggregate or create compilations or databases of Spotify Content." Spotify Content includes user data.
- **V.3:** Only request the data you need.
- **V.4:** Get explicit consent before using Spotify Personal Data "for any purpose other than displaying it back to the user."
- **V.7:** Keep Spotify Personal Data only "for as long as is necessary."
- **V.8:** Delete a user's Spotify Personal Data within 5 days of them disconnecting.
- **IV.2.5:** Don't transfer Spotify Content to third parties, except data processors such as hosting.
- The Policy also requires a privacy policy and an easy-to-find way for users to disconnect.

Consent plus in-session-only processing covers V.4 and V.7. It does **not** settle III.13 or IV.3.1.a, because neither depends on consent. Whether taste blending passes is up to Spotify's Business review.

## Algorithm rework (proposed)

The blending logic has to change, not just the API calls behind it. Below is a starting design. Tune the weights during home testing.

### What it does today

1. For each participant, fetch the top 20 tracks and top 20 artists (`medium_term`). Cache them per user for 1 hour (`taste-analysis.service.ts`).
2. Build the session profile: common artists, plus common genres that appear in at least 50% of profiles.
3. Get candidates: pick artists and call **Artist Top Tracks**, about 8 tracks each (`queue-generation.service.ts` `getCandidateTracks()`).
4. Score each candidate (`lib/algorithm/scoring.ts`):
   - participant match: 50%, with a +0.3 partial match for genre overlap
   - genre match: 30%
   - liked-artist boost: 20%
   - diversity penalty: -30% per repeated artist
5. Dedupe against the queue and `playedTracks`, and keep the first 3 positions stable.

### What breaks

- **Step 3:** the endpoint has been removed, so the candidate pool is empty.
- **Genres** feed 30% of the score plus the partial matches. Neither changelog promises the artist `genres` field, so treat it as optional.
- **The 1-hour cache** is per user and outlives the session. That conflicts with Terms V.7 (keep data only as long as needed) and the consent and deletion rules.

### Proposed design

- **Candidate pool:** the union of:
  - each consenting participant's own top tracks from `GET /me/top/tracks` (still available; use `limit=50` with `short_term` and `medium_term`)
  - tracks guests add in the UI through search (`limit` of 10 or less)
  - tracks liked during the session

  This needs no catalog expansion, and it's two calls per participant at join. Expanding later through `search?q=artist:"Name"` costs more calls at 10 results each.
- **Scoring:**
  - **Overlap, about 50%:** the share of participants whose top tracks contain the track, or whose top artists contain one of its artists.
  - **Fairness, about 20%:** boost tracks that came from participants who are under-represented in the recent queue, so one person's taste doesn't take over the room.
  - **Likes, about 20%:** boost the artists of liked tracks.
  - **Genre, about 10%:** only when `genres` is present. Otherwise give its weight to overlap.
  - Keep the diversity penalty, the dedupe and the stable top 3.
- **Data:**
  - Fetch top items only after the participant consents at join.
  - Keep them on the session object, not in a cross-session cache.
  - Drop them when the participant leaves or the session ends, and set a TTL on session keys in Redis.
- **Tests:** update `scoring` and `queue-generation` tests for the new candidate source and for missing `genres`.

## Where the code is affected

| Area | File | Issue |
|---|---|---|
| Candidate tracks | `src/lib/services/spotify.service.ts` `searchTracksByArtist()` | Calls `getArtistTopTracks(artistId, "US")`, which has been removed. Used by `queue-generation.service.ts:96`. |
| Genre search | `spotify.service.ts` `searchTracksByGenre()` | Default `limit = 20`, but the max is now 10. |
| Track search API | `src/app/api/search/tracks/route.ts` | Zod allows `max(50)` and the default is 20. Change the max to 10. |
| Taste profile | `src/lib/services/taste-analysis.service.ts` | Depends on artist `genres`, which may be missing. Profiles are cached for 1 hour. Check against III.13 and IV.3.1.a. |
| Audio features | `spotify.service.ts` `getAudioFeatures()`, `src/app/api/test/spotify/route.ts`, `src/lib/algorithm/audio-features.ts` | Deprecated endpoint. Only the test route uses it. Remove it. |
| User email | `src/auth.ts` (`user-read-email` scope), `src/components/LogRocketProvider.tsx:26` | `email` was removed from the user object. LogRocket receives the session email, which runs into Terms IV.2.5 and V.3. Drop the scope and the identify field. |
| Session data | `src/lib/session/*`, `playedTracks`, `profile.tasteProfiles` | Needs explicit consent at join, deletion when the session ends or a user leaves, and deletion within 5 days of disconnect. |
| Server in a container | `server.ts` | Hardcodes `dev.local` as the hostname and exits if `certificates/` is missing. In a container it has to listen on `0.0.0.0` and take the hostname and cert paths from env. |
| Container | README mentions `docker build`; `docker-compose.yml` only has Redis | The repo has no `Dockerfile`. Add one, and add an `app` service to compose next to `redis` (`REDIS_URL=redis://redis:6379`). |
| OAuth on the LAN | `.env.example`, Spotify Dashboard | Spotify allows plain HTTP only on loopback (`http://127.0.0.1:PORT`), and `localhost` isn't allowed. Guests' phones join over the LAN, so they need an HTTPS hostname they can resolve (for example a local DNS name with a cert their phones trust), and the redirect URI must match it exactly. Spotify's docs don't say whether a private LAN IP is accepted. |
| Devices | `/api/playback/init`, `DeviceSelector` | The TV and stereo only show up in Get Available Devices while they're on and signed in to the host's Spotify account. |

## Hosting notes (later, only if it goes public)

- Socket.IO needs a long-lived Node process, so `server.ts` won't run on Vercel as written.
- One always-on box plus Redis should be enough. Prices from each provider's page, checked Dec 27, 2026:
  - **Railway:** Hobby is $5/mo and includes $5 of usage. After that it's $10 per GB of RAM and $20 per vCPU a month.
  - **Fly.io:** `shared-cpu-1x` 1GB is $6.70/mo and 256MB is $2.19/mo.
  - **Render:** $7 for 512MB, plus Key Value at $10 for 256MB.
- Expect roughly $5–45/mo from launch up to about 1,000 parties a weekend. At that size, Spotify rate limits are likely to bind before hosting does.
- Audio streams from Spotify to the host's device, so bandwidth costs are negligible.

## Sources

- https://developer.spotify.com/blog/2026-12-08-updates-to-spotify-for-developers
- https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers
- https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security
- https://developer.spotify.com/personal/documentation/web-api/references/changes/february-2026.md
- https://developer.spotify.com/personal/documentation/web-api/references/changes/december-2026
- https://developer.spotify.com/policy
- https://developer.spotify.com/terms
- https://docs.railway.com/pricing/plans
- https://docs.fly.io/about/pricing.md
- https://render.com/pricing.md
- https://developer.spotify.com/personal/documentation/web-api/concepts/redirect_uri

Quotes were read from these pages on Dec 26–27, 2026. Re-check them before relying on them for a Business application.
