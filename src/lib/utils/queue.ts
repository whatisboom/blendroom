import type { QueueItem } from "@/types";
import { STABLE_TRACK_COUNT } from "@/lib/constants";

/**
 * Normalize queue item positions and stable flags after modifications
 * Sets first 3 items as stable, updates positions sequentially
 */
export function normalizeQueue(queue: QueueItem[]): QueueItem[] {
  return queue.map((item, index) => ({
    ...item,
    position: index,
    isStable: index < STABLE_TRACK_COUNT,
  }));
}
