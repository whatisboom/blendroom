import { QueueGenerationService } from "./services/queue-generation.service";
import type { Session } from "@/types";
import { MIN_QUEUE_SIZE } from "./constants";
import { errorDetails } from "@/lib/utils/log-error";

/** Refills the queue in place and leaves saving to the caller; returns true when the refill added tracks */
export function checkAndRepopulateQueue(session: Session): boolean {
  if (session.queue.length >= MIN_QUEUE_SIZE) {
    return false;
  }

  try {
    const previousSize = session.queue.length;
    session.queue = new QueueGenerationService().regenerateQueue(session);
    session.updatedAt = Date.now();

    console.log(`[AutoRepopulate] Queue refilled from ${previousSize} to ${session.queue.length} tracks`);

    return session.queue.length > previousSize;
  } catch (error) {
    console.error("[AutoRepopulate] Error refilling queue:", errorDetails(error));
    return false;
  }
}
