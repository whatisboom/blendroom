import type { PlaybackState, Session } from "@/types";
import type { SessionStore } from "@/lib/session/store.interface";
import { SpotifyService } from "@/lib/services/spotify.service";
import { checkAndRepopulateQueue } from "@/lib/queue-auto-repopulate";
import { broadcastToSession } from "@/lib/websocket/server";
import { getSessionPlaybackState, invalidatePlaybackState } from "@/lib/playback/state";
import { toClientQueue } from "@/lib/session/client-session";
import { STABLE_TRACK_COUNT } from "@/lib/constants";
import { normalizeQueue } from "./queue";
import { errorDetails } from "./log-error";

/** Spotify reports the previous track for a moment after a play call */
export const RESYNC_GRACE_MS = 5_000;

export type SyncOutcome = "ignored" | "advanced" | "resynced";

const trackUri = (trackId: string) => `spotify:track:${trackId}`;

export function isSessionDevice(session: Session, state: PlaybackState): boolean {
  return (
    state.device.id === session.activeDeviceId ||
    (!!session.activeDeviceName && state.device.name === session.activeDeviceName)
  );
}

export async function broadcastPlayback(sessionId: string, store: SessionStore): Promise<void> {
  invalidatePlaybackState(sessionId);
  const updated = await store.get(sessionId);
  if (!updated) return;

  broadcastToSession(sessionId, "queue_updated", toClientQueue(updated.queue));
  const state = await getSessionPlaybackState(updated, store);
  if (state && isSessionDevice(updated, state)) {
    broadcastToSession(sessionId, "playback_state_changed", state);
  }
}

/** Once the device has played everything it was given, it gets the next queue track through Spotify's own queue; after a failure the next sync retries */
async function topUpDevice(session: Session, store: SessionStore, accessToken: string): Promise<void> {
  if ((session.deviceUpcoming ?? []).length > 0 || session.queue.length === 0) return;
  const next = session.queue[0].track.id;
  try {
    await new SpotifyService(accessToken).addToQueue(trackUri(next), session.activeDeviceId);
  } catch (error) {
    console.error(`[Playback] Could not queue the next track for session ${session.id}:`, errorDetails(error));
    return;
  }
  session.deviceUpcoming = [next];
  await store.set(session.id, session);
}

async function finishTrackStart(
  session: Session,
  store: SessionStore,
  accessToken: string,
  startedTrackId: string,
  now: number
): Promise<void> {
  session.nowPlaying = { trackId: startedTrackId, startedAt: now };
  session.votes.skip = [];
  session.queue = normalizeQueue(session.queue);
  session.updatedAt = now;
  await checkAndRepopulateQueue(session, store);
  await store.set(session.id, session);
  await topUpDevice(session, store, accessToken);
  await broadcastPlayback(session.id, store);
}

/**
 * Gives the device the chosen track plus only the stable tracks after it, which regeneration
 * never changes, so the device cannot drift from the session queue
 */
export async function playQueueFrom(
  session: Session,
  store: SessionStore,
  accessToken: string,
  position = 0,
  now: number = Date.now()
): Promise<void> {
  if (position < 0 || position >= session.queue.length) {
    throw new Error("Invalid queue position");
  }

  const target = session.queue[position].track.id;
  const following = session.queue
    .slice(position + 1, position + 1 + STABLE_TRACK_COUNT)
    .map((item) => item.track.id);
  await new SpotifyService(accessToken).play(session.activeDeviceId, [target, ...following].map(trackUri));

  const started = session.queue.splice(0, position + 1);
  session.playedTracks.push(...started.map((item) => item.track.id));
  session.deviceUpcoming = following;
  await finishTrackStart(session, store, accessToken, target, now);
}

async function advanceTo(
  session: Session,
  store: SessionStore,
  accessToken: string,
  trackId: string,
  now: number
): Promise<void> {
  session.queue.shift();
  session.playedTracks.push(trackId);
  const upcoming = session.deviceUpcoming ?? [];
  session.deviceUpcoming = upcoming[0] === trackId ? upcoming.slice(1) : [];
  await finishTrackStart(session, store, accessToken, trackId, now);
}

export async function skipCurrentTrack(
  session: Session,
  store: SessionStore,
  accessToken: string,
  now: number = Date.now()
): Promise<void> {
  const next = session.queue[0];
  if (next && (session.deviceUpcoming ?? [])[0] === next.track.id) {
    await new SpotifyService(accessToken).skipToNext(session.activeDeviceId);
    await advanceTo(session, store, accessToken, next.track.id, now);
    return;
  }

  if (next) {
    await playQueueFrom(session, store, accessToken, 0, now);
    return;
  }

  await new SpotifyService(accessToken).skipToNext(session.activeDeviceId);
  session.nowPlaying = undefined;
  session.deviceUpcoming = [];
  session.votes.skip = [];
  session.updatedAt = now;
  await store.set(session.id, session);
  await broadcastPlayback(session.id, store);
}

/** Decides from what the session device reports, never from what a client claims it saw */
export async function syncWithDevice(
  session: Session,
  store: SessionStore,
  accessToken: string,
  now: number = Date.now()
): Promise<SyncOutcome> {
  if (!session.nowPlaying) return "ignored";

  invalidatePlaybackState(session.id);
  const state = await getSessionPlaybackState(session, store, now);
  if (!state?.item || !isSessionDevice(session, state)) return "ignored";

  const trackId = state.item.id;
  if (trackId === session.nowPlaying.trackId) {
    await topUpDevice(session, store, accessToken);
    return "ignored";
  }

  if (session.queue[0]?.track.id === trackId) {
    await advanceTo(session, store, accessToken, trackId, now);
    return "advanced";
  }

  if (now - session.nowPlaying.startedAt < RESYNC_GRACE_MS) return "ignored";
  if (!state.is_playing || session.queue.length === 0) return "ignored";

  await playQueueFrom(session, store, accessToken, 0, now);
  return "resynced";
}
