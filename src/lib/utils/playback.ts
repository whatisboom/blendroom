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

/** A device sync is not user activity, so its writes keep the session's expiry */
type WriteKind = "activity" | "sync";

function save(store: SessionStore, session: Session, kind: WriteKind): Promise<void> {
  return kind === "activity" ? store.set(session.id, session) : store.setKeepingExpiry(session.id, session);
}

/** Once the device has played everything it was given, it gets the next queue track through Spotify's own queue; after a failure the next sync retries */
async function topUpDevice(session: Session, store: SessionStore, accessToken: string, kind: WriteKind): Promise<void> {
  if ((session.deviceUpcoming ?? []).length > 0 || session.queue.length === 0) return;
  const next = session.queue[0].track.id;
  try {
    await new SpotifyService(accessToken).addToQueue(trackUri(next), session.activeDeviceId);
  } catch (error) {
    console.error(`[Playback] Could not queue the next track for session ${session.id}:`, errorDetails(error));
    return;
  }
  session.deviceUpcoming = [next];
  await save(store, session, kind);
}

async function finishTrackStart(
  session: Session,
  store: SessionStore,
  accessToken: string,
  startedTrackId: string,
  now: number,
  kind: WriteKind
): Promise<void> {
  session.nowPlaying = { trackId: startedTrackId, startedAt: now };
  session.votes.skip = [];
  session.queue = normalizeQueue(session.queue);
  session.updatedAt = now;
  checkAndRepopulateQueue(session);
  await save(store, session, kind);
  await topUpDevice(session, store, accessToken, kind);
  await broadcastPlayback(session.id, store);
}

async function playFrom(
  session: Session,
  store: SessionStore,
  accessToken: string,
  position: number,
  now: number,
  kind: WriteKind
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
  await finishTrackStart(session, store, accessToken, target, now, kind);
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
  await playFrom(session, store, accessToken, position, now, "activity");
}

async function advanceTo(
  session: Session,
  store: SessionStore,
  accessToken: string,
  trackId: string,
  now: number,
  kind: WriteKind
): Promise<void> {
  session.queue.shift();
  session.playedTracks.push(trackId);
  const upcoming = session.deviceUpcoming ?? [];
  session.deviceUpcoming = upcoming[0] === trackId ? upcoming.slice(1) : [];
  await finishTrackStart(session, store, accessToken, trackId, now, kind);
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
    await advanceTo(session, store, accessToken, next.track.id, now, "activity");
    return;
  }

  if (next) {
    await playFrom(session, store, accessToken, 0, now, "activity");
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
    await topUpDevice(session, store, accessToken, "sync");
    return "ignored";
  }

  if (session.queue[0]?.track.id === trackId) {
    await advanceTo(session, store, accessToken, trackId, now, "sync");
    return "advanced";
  }

  if (now - session.nowPlaying.startedAt < RESYNC_GRACE_MS) return "ignored";
  if (!state.is_playing || session.queue.length === 0) return "ignored";

  await playFrom(session, store, accessToken, 0, now, "sync");
  return "resynced";
}
