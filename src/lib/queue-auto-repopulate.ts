import { QueueGenerationService } from "./services/queue-generation.service";
import type { Session } from "@/types";
import type { SessionStore } from "./session/store.interface";
import { MIN_QUEUE_SIZE } from "./constants";
import { errorDetails } from "@/lib/utils/log-error";

/** Returns true when the refill added tracks */
export async function checkAndRepopulateQueue(
  session: Session,
  store: SessionStore
): Promise<boolean> {
  if (session.queue.length >= MIN_QUEUE_SIZE) {
    return false;
  }

  try {
    const previousSize = session.queue.length;
    session.queue = new QueueGenerationService().regenerateQueue(session);
    session.updatedAt = Date.now();
    await store.set(session.id, session);

    console.log(`[AutoRepopulate] Queue refilled from ${previousSize} to ${session.queue.length} tracks`);

    return session.queue.length > previousSize;
  } catch (error) {
    console.error("[AutoRepopulate] Error refilling queue:", errorDetails(error));
    return false;
  }
}
