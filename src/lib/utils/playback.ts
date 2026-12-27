import type { Session } from "@/types";
import type { SessionStore } from "@/lib/session/store.interface";
import { SpotifyService } from "@/lib/services/spotify.service";
import { checkAndRepopulateQueue } from "@/lib/queue-auto-repopulate";
import { broadcastToSession } from "@/lib/websocket/server";
import { getSessionPlaybackState, invalidatePlaybackState } from "@/lib/playback/state";
import { normalizeQueue } from "./queue";

/** Spotify reports the previous track for a moment after a play call */
export const RESYNC_GRACE_MS = 5_000;

export type TrackChangeOutcome = "ignored" | "advanced" | "resynced";

export async function broadcastPlayback(sessionId: string, store: SessionStore): Promise<void> {
  invalidatePlaybackState(sessionId);
  const updated = await store.get(sessionId);
  if (!updated) return;

  broadcastToSession(sessionId, "queue_updated", updated.queue);
  const state = await getSessionPlaybackState(updated, store);
  if (state) {
    broadcastToSession(sessionId, "playback_state_changed", state);
  }
}

async function finishTrackStart(
  session: Session,
  store: SessionStore,
  startedTrackId: string,
  now: number
): Promise<void> {
  session.nowPlaying = { trackId: startedTrackId, startedAt: now };
  session.votes.skip = [];
  session.queue = normalizeQueue(session.queue);
  session.updatedAt = now;
  await store.set(session.id, session);
  await checkAndRepopulateQueue(session, store);
  await broadcastPlayback(session.id, store);
}

/** Replaces Spotify's play list with the session queue, so later regenerations cannot drift from what plays */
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

  const uris = session.queue.slice(position).map((item) => `spotify:track:${item.track.id}`);
  await new SpotifyService(accessToken).play(session.activeDeviceId, uris);

  const started = session.queue.splice(0, position + 1);
  session.playedTracks.push(...started.map((item) => item.track.id));
  await finishTrackStart(session, store, started[started.length - 1].track.id, now);
}

export async function skipCurrentTrack(
  session: Session,
  store: SessionStore,
  accessToken: string,
  now: number = Date.now()
): Promise<void> {
  if (session.queue.length > 0) {
    await playQueueFrom(session, store, accessToken, 0, now);
    return;
  }

  await new SpotifyService(accessToken).skipToNext(session.activeDeviceId);
  session.nowPlaying = undefined;
  session.votes.skip = [];
  session.updatedAt = now;
  await store.set(session.id, session);
  await broadcastPlayback(session.id, store);
}

/** Every participant reports the track change it sees; only the first report for a track changes the queue */
export async function handleTrackChange(
  session: Session,
  store: SessionStore,
  accessToken: string,
  trackId: string,
  now: number = Date.now()
): Promise<TrackChangeOutcome> {
  if (session.nowPlaying?.trackId === trackId) {
    return "ignored";
  }

  const next = session.queue[0];
  if (next && next.track.id === trackId) {
    session.queue.shift();
    session.playedTracks.push(trackId);
    await finishTrackStart(session, store, trackId, now);
    return "advanced";
  }

  if (session.nowPlaying && now - session.nowPlaying.startedAt < RESYNC_GRACE_MS) {
    return "ignored";
  }

  if (session.queue.length === 0) {
    return "ignored";
  }

  await playQueueFrom(session, store, accessToken, 0, now);
  return "resynced";
}
