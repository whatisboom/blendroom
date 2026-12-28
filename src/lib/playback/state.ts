import type { PlaybackState, Session } from "@/types";
import type { SessionStore } from "@/lib/session/store.interface";
import { SpotifyService } from "@/lib/services/spotify.service";
import { getPlaybackAccessToken } from "./owner";

const STATE_CACHE_MS = 3_000;

const cache = new Map<string, { fetchedAt: number; state: PlaybackState }>();

/** Every participant polls; one Spotify call per session per cache window serves them all */
export async function getSessionPlaybackState(
  session: Session,
  store: SessionStore,
  now: number = Date.now()
): Promise<PlaybackState | null> {
  const cached = cache.get(session.id);
  if (cached && now - cached.fetchedAt < STATE_CACHE_MS) {
    return cached.state;
  }

  const accessToken = await getPlaybackAccessToken(session, store, now);
  if (!accessToken) return null;

  const state = await new SpotifyService(accessToken).getPlaybackState();
  cache.set(session.id, { fetchedAt: now, state });
  return state;
}

export function invalidatePlaybackState(sessionId: string): void {
  cache.delete(sessionId);
}
