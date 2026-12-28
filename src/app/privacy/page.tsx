import type { Metadata } from "next";
import { SESSION_TTL_SECONDS, SPOTIFY_APPS_URL } from "@/lib/constants";
import { formatDuration } from "@/lib/utils/format-duration";
import { DisconnectButton } from "@/components/account/DisconnectButton";

// Operator details come from runtime env, which the Docker build never sees
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Privacy - blendroom" };

const LAST_UPDATED = "December 28, 2026";

export default function PrivacyPage() {
  const operator = process.env.PRIVACY_OPERATOR_NAME ?? "";
  const contact = process.env.PRIVACY_CONTACT_EMAIL ?? "";

  return (
    <main className="max-w-2xl mx-auto p-8 space-y-8 text-gray-300">
      <h1 className="text-3xl font-bold text-white">Privacy</h1>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-white">Who runs this</h2>
        <p>
          This blendroom server is run by {operator}. blendroom is self-hosted software, so{" "}
          {operator} runs this copy and holds the data described here. The people who wrote
          blendroom never see it.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-white">What blendroom gets from Spotify</h2>
        <p>
          When you sign in with Spotify, blendroom receives your Spotify user ID, display name and
          profile picture. blendroom does not use the picture or store it on its server. It asks
          Spotify for these permissions:
        </p>
        <ul className="list-disc pl-6 space-y-1">
          <li>
            Your top tracks and artists. They are read only if you choose to share your taste when
            you create or join a session.
          </li>
          <li>
            Your devices, playback state and current track. They are read only if you are a DJ
            choosing or connecting the session&apos;s device, to list your devices and show what is
            playing.
          </li>
          <li>
            Control of playback, used only on the device the session&apos;s DJ connects, with that
            DJ&apos;s account.
          </li>
        </ul>
        <p>
          blendroom never asks for your email address and does not read your listening history
          beyond your top tracks and artists.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-white">What blendroom keeps, and where</h2>
        <ul className="list-disc pl-6 space-y-1">
          <li>
            In your browser: an encrypted sign-in cookie holding your Spotify user ID, display name,
            picture link and Spotify tokens.
          </li>
          <li>
            On {operator}&apos;s server, attached to the session you are in: your Spotify user ID and
            display name, when you joined, whether you are host or DJ, whether you share your taste,
            your top tracks and artists if you shared them, the tracks you suggest, add and like, and
            your skip votes. If you are the DJ who connected the session&apos;s device, the
            device&apos;s name, type and ID and your Spotify tokens are kept there too, so the session
            can control playback.
          </li>
          <li>
            In {operator}&apos;s server logs: blendroom does not write your Spotify user ID, name or
            tokens to them.
          </li>
        </ul>
        <p>
          Cookies: blendroom sets only its own sign-in cookies, which keep you signed in and protect
          the sign-in flow. It sets no third-party or tracking cookies; album art loads from
          Spotify&apos;s image servers. Signing out or pressing Disconnect removes the cookie that keeps
          you signed in. The others expire after a few minutes or when you close your browser, and
          clearing this site&apos;s data in your browser removes all of them.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-white">Who sees it</h2>
        <p>
          Other people in your session see your display name and Spotify user ID, when you joined,
          whether you are host or DJ, whether you share your taste, the tracks you add and like, and
          your skip votes. If you are the DJ who connected the device, they also see its name, type
          and ID and what it is playing. Tracks from your top tracks and tracks you suggest can
          appear in the shared queue without your name on them, but your list of top tracks and
          artists, which tracks you suggested, and your tokens are never shown. Apart from the requests it makes to Spotify, blendroom sends none
          of this anywhere: there is no analytics and no advertising.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-white">When it is deleted</h2>
        <ul className="list-disc pl-6 space-y-1">
          <li>When you leave the session.</li>
          <li>
            Automatically after {formatDuration(SESSION_TTL_SECONDS)} without any activity in the
            session.
          </li>
          <li>Right away, in every session you are in, when you press Disconnect below.</li>
        </ul>
        <p>
          Tracks already in the queue stay after you leave or disconnect. A track you added as DJ
          keeps your Spotify user ID next to it until the session expires; other tracks carry nothing
          about you.
        </p>
        <p>Signing out removes the sign-in cookie from your browser.</p>
      </section>

      <section id="disconnect" className="space-y-3">
        <h2 className="text-xl font-semibold text-white">Disconnect</h2>
        <p>
          Disconnect removes you from every session you are in, deletes your data from every session
          except the queue attribution described above, and signs you out. To also remove
          blendroom&apos;s permission from your Spotify account, open{" "}
          <a href={SPOTIFY_APPS_URL} target="_blank" rel="noopener noreferrer" className="underline hover:text-white">
            spotify.com/account/apps
          </a>
          .
        </p>
        <DisconnectButton />
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-white">Contact</h2>
        <p>
          Questions or deletion requests:{" "}
          <a href={`mailto:${contact}`} className="underline hover:text-white">
            {contact}
          </a>
        </p>
      </section>

      <p className="text-sm text-gray-500">Last updated {LAST_UPDATED}</p>
    </main>
  );
}
