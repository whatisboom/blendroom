import type { Session } from "@/types";
import type { SessionStore } from "@/lib/session/store.interface";
import { refreshSpotifyToken } from "@/lib/spotify/token";

const REFRESH_MARGIN_MS = 60_000;

/** Null until a DJ connects a device; every guest's playback calls go through this account */
export async function getPlaybackAccessToken(
  session: Session,
  store: SessionStore,
  now: number = Date.now()
): Promise<string | null> {
  const owner = session.playbackOwner;
  if (!owner) return null;
  if (owner.expiresAt - REFRESH_MARGIN_MS > now) return owner.accessToken;

  const refreshed = await refreshSpotifyToken(owner.refreshToken, now);
  session.playbackOwner = { userId: owner.userId, ...refreshed };

  const latest = await store.get(session.id);
  const stillOwner =
    latest?.playbackOwner?.userId === owner.userId &&
    latest.playbackOwner.refreshToken === owner.refreshToken;
  if (latest && stillOwner) {
    latest.playbackOwner = session.playbackOwner;
    await store.setKeepingExpiry(session.id, latest);
  }

  return refreshed.accessToken;
}
