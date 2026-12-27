import { buildCandidatePool } from "../algorithm/candidates";
import { buildScoringContext, selectTracks, type QueuedTrack } from "../algorithm/scoring";
import { MAX_QUEUE_SIZE, STABLE_TRACK_COUNT } from "../constants";
import type { Session, QueueItem } from "@/types";

/** Makes no Spotify calls, so the result never depends on whose token triggered it */
export class QueueGenerationService {
  constructor(private readonly random: () => number = Math.random) {}

  /** Keeps the stable head and every track a person added; fills the rest from the pool */
  regenerateQueue(session: Session, maxSize = MAX_QUEUE_SIZE): QueueItem[] {
    const kept = session.queue.filter(
      (item, index) => index < STABLE_TRACK_COUNT || item.addedBy !== "algorithm"
    );

    const excluded = new Set([
      ...kept.map((item) => item.track.id),
      ...session.playedTracks,
    ]);
    const candidates = buildCandidatePool(session, excluded);
    const context = buildScoringContext(session, candidates, this.random);

    const fillCount = Math.max(0, maxSize - kept.length);
    const selected = selectTracks(candidates, context, kept.map(toQueuedTrack), fillCount);

    const now = Date.now();
    const generated: QueueItem[] = selected.map((scored) => ({
      track: scored.track,
      position: 0,
      addedBy: "algorithm",
      addedAt: now,
      isStable: false,
      sourceUserIds: scored.sourceUserIds,
    }));

    return [...kept, ...generated].map((item, index) => ({
      ...item,
      position: index,
      isStable: index < STABLE_TRACK_COUNT,
    }));
  }
}

function toQueuedTrack(item: QueueItem): QueuedTrack {
  const sourceUserIds = item.sourceUserIds
    ?? (item.addedBy === "algorithm" ? [] : [item.addedBy]);
  return { track: item.track, sourceUserIds };
}
