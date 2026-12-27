import type { Session, Track } from "@/types";

export interface Candidate {
  track: Track;
  sourceUserIds: string[];
}

/** Tags each track with everyone it came from, which drives overlap and fairness scoring */
export function buildCandidatePool(
  session: Session,
  excludeTrackIds: Set<string>
): Candidate[] {
  const participantIds = new Set(session.participants.map((p) => p.userId));
  const pool = new Map<string, { track: Track; sources: Set<string> }>();

  const add = (track: Track, userId: string) => {
    if (excludeTrackIds.has(track.id) || !participantIds.has(userId)) return;
    const entry = pool.get(track.id) ?? { track, sources: new Set<string>() };
    entry.sources.add(userId);
    pool.set(track.id, entry);
  };

  for (const profile of session.profile?.tasteProfiles ?? []) {
    for (const track of profile.topTracks) add(track, profile.userId);
  }

  for (const suggestion of session.suggestedTracks) {
    add(suggestion.track, suggestion.userId);
  }

  for (const track of session.likedTracks) {
    for (const vote of session.votes.like) {
      if (vote.trackId === track.id) add(track, vote.userId);
    }
  }

  return Array.from(pool.values()).map(({ track, sources }) => ({
    track,
    sourceUserIds: Array.from(sources),
  }));
}
