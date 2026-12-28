import type { SessionStore } from "@/lib/session/store.interface";
import { withSessionLock } from "@/lib/session/lock";
import { syncWithDevice } from "@/lib/utils/playback";
import { getPlaybackAccessToken } from "./owner";
import { errorDetails } from "@/lib/utils/log-error";

const MONITOR_INTERVAL_MS = 5_000;

const monitors = new Map<string, NodeJS.Timeout>();
const ticking = new Set<string>();

export function stopPlaybackMonitor(sessionId: string): void {
  const timer = monitors.get(sessionId);
  if (timer) clearInterval(timer);
  monitors.delete(sessionId);
}

async function tick(sessionId: string, store: SessionStore): Promise<void> {
  // Ticks stacked behind a slow one would all fire at once when Spotify answers
  if (ticking.has(sessionId)) return;
  ticking.add(sessionId);
  try {
    await withSessionLock(sessionId, async () => {
      const session = await store.get(sessionId);
      if (!session?.playbackOwner) {
        stopPlaybackMonitor(sessionId);
        return;
      }
      const accessToken = await getPlaybackAccessToken(session, store);
      if (accessToken) {
        await syncWithDevice(session, store, accessToken);
      }
    });
  } catch (error) {
    console.error(`[PlaybackMonitor] Sync failed for session ${sessionId}:`, errorDetails(error));
  } finally {
    ticking.delete(sessionId);
  }
}

/** Advances the queue from the server, so playback keeps going while every guest's phone is asleep */
export function ensurePlaybackMonitor(sessionId: string, store: SessionStore): void {
  if (monitors.has(sessionId)) return;
  const timer = setInterval(() => void tick(sessionId, store), MONITOR_INTERVAL_MS);
  timer.unref();
  monitors.set(sessionId, timer);
}
