# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

### Development
```bash
npm run dev              # Start custom HTTPS server with Socket.IO (REQUIRED for WebSocket)
npm run build            # Production build
npm start                # Run the custom server against the production build
npm run lint             # Run ESLint
docker compose up -d --build   # App + Redis on the LAN (see README "Run It on Your Home Network")
```

### Testing
```bash
npm test                 # Run all tests (Vitest)
npm run test:unit        # Run unit tests only
npm run test:coverage    # Run tests with coverage report
npm run test:ui          # Open Vitest UI
npm run test:watch       # Run tests in watch mode
```

**Important**: Always use `npm run dev` (NOT `npm run dev:certs`) to run the development server. The custom server in `server.ts` is required for Socket.IO integration.

## Architecture Overview

**Spotify Collab** is a collaborative music session app where multiple users' musical tastes algorithmically influence a shared playlist in real-time.

### Tech Stack
- **Next.js 15** (App Router) with React 19
- **NextAuth.js v4** with Spotify OAuth
- **Socket.IO** for real-time WebSocket communication
- **Redis** pub/sub for cross-context event broadcasting
- **Zustand** for client state management
- **Vitest** with React Testing Library

### Core Services (`src/lib/services/`)

**SpotifyService** (`spotify.service.ts`):
- Wrapper around spotify-web-api-node
- Handles rate limiting via spotifyRateLimiter
- Methods: getUserTopTracks, getUserTopArtists, searchTracks (capped at `SPOTIFY_SEARCH_MAX_LIMIT`), getTrack, playback methods
- Spotify's Jan 2027 developer terms removed recommendations, audio features and artist top tracks; don't reintroduce them

**TasteAnalysisService** (`taste-analysis.service.ts`):
- `analyzeUserTaste(userId)` reads one participant's top tracks (short and medium term) and top artists with their own token
- Only called for participants who consented at join or create (`sharesTaste`); no cache
- Pure helpers build the session profile (common artists, genres)

**QueueGenerationService** (`queue-generation.service.ts`):
- `regenerateQueue(session)` is synchronous and makes no Spotify calls; it scores the candidate pool (see the algorithm section)
- Keeps the stable top tracks and every track a person added, fills the rest

**SessionService** (`session.service.ts`):
- CRUD operations for sessions
- Participant and DJ management, taste consent at join
- `leaveSession` deletes the participant's taste profile, suggestions, votes and, if they own playback, the playback credentials

### WebSocket Architecture

**Critical Pattern**: Next.js API routes run in serverless functions and cannot access Socket.IO directly.

**Solution**: Redis pub/sub bridge
1. API routes call `broadcastToSession(sessionId, event, data)` in `lib/websocket/server.ts`
2. Function publishes to Redis channel: `session:{sessionId}:{event}`
3. WebSocket server subscribes to `session:*` pattern
4. WebSocket server broadcasts to Socket.IO rooms

**Event Types** (`lib/websocket/events.ts`):
- Single source of truth for all WebSocket events
- Type-safe interfaces in `types/websocket.ts`

**Server → Client Events**:
- `participant_joined`, `participant_left`
- `queue_updated` (triggers on add/reorder/generate/playback changes)
- `playback_state_changed`, `track_skipped`
- `vote_updated`, `dj_assigned`, `dj_removed`
- `session_settings_updated`, `session_ended`

**Client Hook** (`hooks/useSocket.ts`):
- Auto-connect with reconnection
- Auto-join session room on mount
- Cleanup on unmount

### Queue Generation Algorithm (`lib/algorithm/scoring.ts`)

**Candidate pool** (`lib/algorithm/candidates.ts`), present participants only:
1. Top tracks of participants who share their taste (stored on the session profile)
2. Tracks guests suggested through search (`session.suggestedTracks`)
3. Tracks liked in the session (`session.likedTracks`)

Each candidate carries `sourceUserIds`, the people whose taste or picks put it there.

**Scoring** (`SCORE_WEIGHTS` in `scoring.ts`):
- **Overlap**: how many participants' tastes contain the track (artist-only matches get partial credit)
- **Fairness**: favors tracks from people who have less than an equal share of the queue being built
- **Likes**: session likes for the track or its artists
- **Genre**: only when Spotify returned genres; otherwise its weight moves to overlap
- **Diversity penalty** per artist shared with the last few queued tracks
- Played and already-queued tracks are excluded; the stable top of the queue is kept

**Background Regeneration** (`lib/queue-background-regen.ts`):
- Triggered on participant join/leave, suggestions and likes
- Debounced to batch changes, locked against concurrent runs

**Auto-repopulate** (`lib/queue-auto-repopulate.ts`):
- Refills the queue in place when it drops below `MIN_QUEUE_SIZE`; the caller saves the session

### Session Storage Abstraction (`lib/session/`)

**SessionStore Interface** (`store.interface.ts`):
- Pluggable storage backend
- Methods: get, getByCode, set, setKeepingExpiry, delete, list, exists, getByUserId, unindexUser

**Implementations**:
- **MemoryStore** (`memory-store.ts`): Default, in-memory storage
- **RedisStore** (`redis-store.ts`): Redis-backed persistence

**Configuration**: Set `SESSION_STORE=redis` in `.env` to use Redis

**Expiry**: both stores expire a session `SESSION_TTL_SECONDS` after its last `set`. Writes that are not user activity, like saving a refreshed playback token or a device sync (`syncWithDevice`, run by the monitor and `track-change`), use `setKeepingExpiry` so they never keep a session alive. Taste data and playback credentials live only on the session, so they go with it.

### Authentication Flow (`auth.ts`)

- Spotify OAuth via NextAuth.js with JWT strategy
- Scopes: user-top-read, user-read-playback-state, user-modify-playback-state, user-read-currently-playing (no email, no streaming)
- Automatic token refresh when access token expires (`lib/spotify/token.ts`)
- Protected routes enforced via `middleware.ts` (all routes except `/`, `/login`, `/privacy`, `/api/auth/*`; the matcher anchors each, so `/privacy-settings` is protected)

### Session Data Structure (`types/session.ts`)

Read the type for the full shape. Fields with rules attached:
- `profile`: participants' taste data; never sent to browsers (`toClientSession` strips it)
- `playbackOwner`: Spotify tokens of the DJ who connected the device; never sent to browsers
- `nowPlaying`: the track the session last started, used to make track-change reports idempotent
- `suggestedTracks`, `likedTracks`: feed the candidate pool; `suggestedTracks` (who suggested what) is never sent to browsers
- `playedTracks`: prevents repeats for the session's lifetime

`GET /api/session/[id]` returns `ClientSession`; any new server-only field must be stripped in `lib/session/client-session.ts`.

### API Route Pattern

Standard structure for all API routes:
1. Auth check via `getServerSession(authOptions)`
2. Validate input (Zod schemas)
3. Business logic via services
4. Broadcast WebSocket event if needed
5. Return typed response
6. Wrap in try/catch with `createErrorResponse()`

### Playback Control (`app/api/playback/`)

**One playback account per session**: the DJ who picks a device in `/api/playback/init` becomes `session.playbackOwner`. Every playback call (state, play, pause, skip, play-from-queue, vote skip, track-change) uses that account via `getPlaybackAccessToken` (`lib/playback/owner.ts`), never the caller's token. Routes return 409 until a device is connected.

**Flow**:
1. A DJ selects a device; their tokens are stored on the session
2. Play, skip and vote skip give the device the target track plus only the stable tracks after it (`playQueueFrom` in `lib/utils/playback.ts`), which regeneration never changes; `session.deviceUpcoming` records what the device holds, and once it has played everything it gets the next track through Spotify's queue
3. A server-side monitor (`lib/playback/monitor.ts`) reads the device every few seconds and calls `syncWithDevice`, so the queue advances while every phone is asleep. It skips a tick while the previous one is still running, and when Spotify refuses the owner's refresh token or answers 401 it clears the playback owner and stops. `/api/playback/track-change` only asks for an early sync; it never trusts the track id a client sends
4. `syncWithDevice` advances when the device reaches `queue[0]`, ignores other devices on the owner's account, and puts the session queue back on the device when it plays anything else
5. Every client polls `/api/playback/state?sessionId=`; reads are cached per session (`lib/playback/state.ts`) and other devices' playback is hidden
6. Play after pause resumes the paused track; play while already playing does nothing

**Locking**: every read-modify-write of a session runs under `withSessionLock` (`lib/session/lock.ts`) and re-reads the session inside it. The lock is not reentrant: code that already holds it (like `checkAndRepopulateQueue` inside playback paths) must not take it again

### Voting System (`app/api/vote/`)

**Backend Implementation** (Complete):
- API routes: `/api/vote/skip` and `/api/vote/like`
- WebSocket events: `vote_updated`, `track_skipped`
- Vote state stored in `session.votes.skip` and `session.votes.like`

**Vote to Skip**:
- Configurable threshold (host sets in session settings)
- Each user votes once per track
- Auto-skip when threshold reached
- Votes cleared on track change
- Votes for a track other than `session.nowPlaying` are rejected (409)
- Reaching the threshold skips on the session device, not the voter's
- Votes invalidated if user leaves

**Like System**:
- Toggle like/unlike current track
- A liked track joins `session.likedTracks` (candidate pool) and boosts its artists in scoring
- Unliking, or every liker leaving, removes it again
- Stored in `session.votes.like`

**Frontend Implementation** (Complete):
- ✅ SkipVoteButton component (`src/components/voting/SkipVoteButton.tsx`)
  - Vote progress bar showing X/Y votes
  - Visual states: default, voted (green), loading
- ✅ LikeButton component (`src/components/voting/LikeButton.tsx`)
  - Heart icon with toggle like/unlike
  - Shows like count, scale animation
- ✅ VotingControls wrapper (`src/components/voting/VotingControls.tsx`)
  - WebSocket integration for real-time updates
  - Clears skip votes on track change
  - Maintains like votes across tracks
- ✅ Toast notifications for vote events

### Privacy and Disconnect

- `/privacy` (`app/privacy/page.tsx`) is public and renders per request, because the operator details come from runtime env. Any change to what blendroom collects, keeps, logs or sends to browsers (including what `toClientSession` leaves in) must update this page and its `LAST_UPDATED`.
- `POST /api/account/disconnect` leaves every session the caller is still a participant of (found with `store.getByUserId`) through `leaveAndNotify`, the same path as `/api/session/leave`, and drops index entries for sessions they already left; `RedisStore.getByUserId` also prunes entries whose session expired. The client then calls `signOut({ redirect: false })`.
- `leaveSession` removes the user from the store's user index (`unindexUser`); a failure there is logged and does not fail the leave.
- blendroom sends no data to third parties; there is no analytics SDK.

## Type Safety Rules

- **Never use `any` types** (enforced by ESLint)
- **Never use type assertions (`as Type`)** to bypass type mismatches - fix the underlying types
- All API responses must be typed
- Use Zod schemas for API input validation
- Import types from `@/types` barrel export

## Testing Structure

```
tests/
├── unit/           # Services, algorithms, utils (isolated)
├── integration/    # API routes (with mocked Spotify/Redis)
├── component/      # React components (Testing Library)
├── factories/      # Test data generation
└── mocks/          # Mock implementations (Spotify, Redis, NextAuth)
```

**Coverage thresholds**: 80% lines/functions, 75% branches

**Run single test file**:
```bash
npx vitest run tests/unit/path/to/test.test.ts
```

## Common Patterns

### Error Handling
- Use `createErrorResponse(error, "Context Name")` in all API routes
- Log with context tags: `console.log("[Context] Message")`
- Spotify API errors typed via `SpotifyError` interface

### Component Patterns
- Use `"use client"` directive for client components
- TypeScript interfaces for all props
- Local state for loading/error states
- Try/catch with console.error for async actions
- `useSocket` hook for real-time updates

### Service Instantiation
```typescript
const service = new SpotifyService(session.accessToken);
// OR with rate limiting
const result = await spotifyRateLimiter.execute(() =>
  spotifyApi.someMethod()
);
```

## Environment Setup

**Required for development**:
1. Add to `/etc/hosts`: `127.0.0.1 dev.local`
2. Spotify Developer App with redirect URI: `https://dev.local:3000/api/auth/callback/spotify`
3. `.env` file with SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET, NEXTAUTH_SECRET, PRIVACY_OPERATOR_NAME, PRIVACY_CONTACT_EMAIL

**LAN / Docker**: `server.ts` binds `HOST` (default `0.0.0.0`) and reads `APP_HOSTNAME`, `PORT`, `TLS_CERT_PATH` and `TLS_KEY_PATH`. It refuses to start without `NEXTAUTH_URL`, `NEXTAUTH_SECRET`, the Spotify credentials, `PRIVACY_OPERATOR_NAME` and `PRIVACY_CONTACT_EMAIL`. Guests' phones must trust the certificate for the hostname in `NEXTAUTH_URL`.

**HTTPS requirement**: Spotify enforces HTTPS with custom domain (2025+ security policy)

## Important Files

**Architecture**:
- `server.ts` - Custom HTTPS server with Socket.IO initialization
- `src/auth.ts` - NextAuth config with token refresh
- `src/lib/session/store.interface.ts` - Storage abstraction
- `src/lib/websocket/server.ts` - WebSocket server & Redis pub/sub bridge
- `src/lib/queue-background-regen.ts` - Background queue regeneration logic
- `src/lib/algorithm/scoring.ts` - Track scoring algorithm

**Type definitions**:
- `src/types/session.ts` - Core session types
- `src/types/websocket.ts` - WebSocket event types
- `src/types/next-auth.d.ts` - NextAuth session extensions

## Common Issues

### WebSocket not working
- Ensure using `npm run dev` (custom server required)
- Check Redis is running if `SESSION_STORE=redis`
- Verify `broadcastToSession` uses Redis pub/sub pattern
- Look for `[WebSocket] Socket.IO server initialized` in logs

### Queue not regenerating
- Check logs: `[QueueRegen]`
- Verify session has profile (analyzeUserTaste may fail)
- Regeneration runs under the per-session lock (`lib/session/lock.ts`)

### Spotify API errors
- Rate limiting: spotifyRateLimiter handles 429s automatically
- Timeouts: a call through spotifyRateLimiter fails with `SpotifyTimeoutError` (504) after `SPOTIFY_CALL_TIMEOUT_MS`, counting the wait for a rate-limit slot, so a call made under the session lock cannot hold it indefinitely; a call that times out before its turn is never sent
- Token expiry: NextAuth auto-refreshes
- Missing scopes: Check SPOTIFY_SCOPES in auth.ts
- 409 "No playback device is connected": a DJ has to connect a device first, or the playback owner left
- 404 "The playback device is offline": open Spotify on the device and connect it again

### Type errors
- Never use `any` - ESLint will catch
- Never use `as Type` casts - fix underlying types
- Import from `@/types` barrel export
- never commit with failing tests