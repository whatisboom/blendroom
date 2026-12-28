import { QueueGenerationService } from "./services/queue-generation.service";
import type { SessionStore } from "./session/store.interface";
import { broadcastToSession } from "./websocket/server";
import { WS_EVENTS } from "./websocket/events";
import { withSessionLock } from "./session/lock";
import { toClientQueue } from "./session/client-session";
import { errorDetails } from "@/lib/utils/log-error";

/**
 * Background queue regeneration with debouncing and locking
 */

const debounceTimers = new Map<string, NodeJS.Timeout>();

const DEBOUNCE_DELAY_MS = 5000;

/** Debounced so a burst of joins, leaves, likes or suggestions causes one regeneration */
export function triggerBackgroundRegeneration(
  sessionId: string,
  store: SessionStore
): void {
  const existingTimer = debounceTimers.get(sessionId);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }

  const timer = setTimeout(async () => {
    debounceTimers.delete(sessionId);
    await executeQueueRegeneration(sessionId, store);
  }, DEBOUNCE_DELAY_MS);

  debounceTimers.set(sessionId, timer);

  console.log(`[QueueRegen] Debounced regeneration scheduled for session ${sessionId} in ${DEBOUNCE_DELAY_MS}ms`);
}

async function executeQueueRegeneration(
  sessionId: string,
  store: SessionStore
): Promise<void> {
  console.log(`[QueueRegen] Starting regeneration for session ${sessionId}`);

  try {
    await withSessionLock(sessionId, async () => {
      const session = await store.get(sessionId);
      if (!session) {
        console.log(`[QueueRegen] Session ${sessionId} not found, skipping regeneration`);
        return;
      }

      session.queue = new QueueGenerationService().regenerateQueue(session);
      session.updatedAt = Date.now();
      await store.set(sessionId, session);

      console.log(`[QueueRegen] Updated queue with ${session.queue.length} tracks`);
      broadcastToSession(sessionId, WS_EVENTS.QUEUE_UPDATED, toClientQueue(session.queue));
    });
  } catch (error) {
    console.error(`[QueueRegen] Error regenerating queue for session ${sessionId}:`, errorDetails(error));
  }
}

/**
 * Cancel pending regeneration for a session (e.g., when session is deleted)
 */
export function cancelPendingRegeneration(sessionId: string): void {
  const timer = debounceTimers.get(sessionId);
  if (timer) {
    clearTimeout(timer);
    debounceTimers.delete(sessionId);
    console.log(`[QueueRegen] Cancelled pending regeneration for session ${sessionId}`);
  }
}

