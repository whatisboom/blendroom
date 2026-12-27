import type { Session, TasteProfile, Track } from "@/types";
import type { Candidate } from "./candidates";

export const SCORE_WEIGHTS = {
  overlap: 0.5,
  fairness: 0.2,
  likes: 0.2,
  genre: 0.1,
} as const;

// A shared artist is weaker evidence than the exact track being a favorite
const ARTIST_MATCH_CREDIT = 0.5;
const DIVERSITY_PENALTY_PER_ARTIST = 0.3;
const DIVERSITY_WINDOW = 3;
// Small enough not to reorder clearly different scores, large enough to vary near-ties
const TIEBREAK_JITTER = 0.05;

export interface ScoredTrack {
  track: Track;
  sourceUserIds: string[];
  score: number;
  reasons: string[];
}

export interface ScoringContext {
  voices: string[];
  artistsByUser: Map<string, Set<string>>;
  genresByArtist: Map<string, string[]>;
  commonGenres: string[];
  likedTrackIds: Set<string>;
  likedArtistIds: Set<string>;
  random: () => number;
}

export interface QueuedTrack {
  track: Track;
  sourceUserIds: string[];
}

interface QueueState {
  recentTracks: Track[];
  sourceCounts: Map<string, number>;
  attributedCount: number;
}

/** Voices are present participants whose taste or picks feed the pool: the denominator for overlap and fairness */
export function buildScoringContext(
  session: Session,
  candidates: Candidate[],
  random: () => number = Math.random
): ScoringContext {
  const participantIds = new Set(session.participants.map((p) => p.userId));
  const tasteProfiles = (session.profile?.tasteProfiles ?? []).filter((p) =>
    participantIds.has(p.userId)
  );

  const voices = new Set<string>(tasteProfiles.map((p) => p.userId));
  for (const candidate of candidates) {
    for (const userId of candidate.sourceUserIds) voices.add(userId);
  }

  const likedTrackIds = new Set(session.votes.like.map((v) => v.trackId));
  const likedArtistIds = new Set(
    session.likedTracks
      .filter((t) => likedTrackIds.has(t.id))
      .flatMap((t) => t.artists.map((a) => a.id))
  );

  return {
    voices: Array.from(voices),
    artistsByUser: new Map(tasteProfiles.map((p) => [p.userId, artistIdsOf(p)])),
    genresByArtist: genresByArtist(tasteProfiles),
    commonGenres: session.profile?.commonGenres ?? [],
    likedTrackIds,
    likedArtistIds,
    random,
  };
}

/** Greedy, so fairness and the diversity penalty see tracks picked earlier in the same batch */
export function selectTracks(
  candidates: Candidate[],
  context: ScoringContext,
  queuedTracks: QueuedTrack[],
  count: number
): ScoredTrack[] {
  const state: QueueState = { recentTracks: [], sourceCounts: new Map(), attributedCount: 0 };
  queuedTracks.forEach((queued) => recordQueued(state, queued));

  const remaining = [...candidates];
  const selected: ScoredTrack[] = [];

  while (selected.length < count && remaining.length > 0) {
    let bestIndex = 0;
    let best = scoreCandidate(remaining[0], context, state);
    for (let i = 1; i < remaining.length; i++) {
      const scored = scoreCandidate(remaining[i], context, state);
      if (scored.score > best.score) {
        best = scored;
        bestIndex = i;
      }
    }

    selected.push(best);
    recordQueued(state, best);
    remaining.splice(bestIndex, 1);
  }

  return selected;
}

export function scoreCandidate(
  candidate: Candidate,
  context: ScoringContext,
  state: QueueState
): ScoredTrack {
  const hasGenreData = context.commonGenres.length > 0;
  const overlapWeight = hasGenreData
    ? SCORE_WEIGHTS.overlap
    : SCORE_WEIGHTS.overlap + SCORE_WEIGHTS.genre;

  const overlap = overlapScore(candidate, context);
  const fairness = fairnessScore(candidate, context, state);
  const likes = likesScore(candidate.track, context);
  const genre = hasGenreData ? genreScore(candidate.track, context) : 0;
  const penalty = diversityPenalty(candidate.track, state);

  const score =
    overlap * overlapWeight +
    fairness * SCORE_WEIGHTS.fairness +
    likes * SCORE_WEIGHTS.likes +
    genre * SCORE_WEIGHTS.genre -
    penalty +
    context.random() * TIEBREAK_JITTER;

  const reasons = [
    `Overlap: ${percent(overlap)}`,
    `Fairness: ${percent(fairness)}`,
    `Likes: ${percent(likes)}`,
  ];
  if (hasGenreData) reasons.push(`Genre: ${percent(genre)}`);
  if (penalty > 0) reasons.push(`Diversity penalty: -${percent(penalty)}`);

  return { track: candidate.track, sourceUserIds: candidate.sourceUserIds, score, reasons };
}

/** Full credit per voice who loves or picked the track, partial when only its artist is a favorite */
function overlapScore(candidate: Candidate, context: ScoringContext): number {
  if (context.voices.length === 0) return 0;

  const sources = new Set(candidate.sourceUserIds);
  const trackArtistIds = candidate.track.artists.map((a) => a.id);

  let total = 0;
  for (const userId of context.voices) {
    if (sources.has(userId)) {
      total += 1;
    } else if (trackArtistIds.some((id) => context.artistsByUser.get(userId)?.has(id))) {
      total += ARTIST_MATCH_CREDIT;
    }
  }

  return total / context.voices.length;
}

/** Largest deficit among the track's sources: 1 with nothing queued yet, 0 once at an equal share */
function fairnessScore(
  candidate: Candidate,
  context: ScoringContext,
  state: QueueState
): number {
  const voiceCount = context.voices.length;
  let best = 0;

  for (const userId of candidate.sourceUserIds) {
    if (!context.voices.includes(userId)) continue;
    const share = state.attributedCount === 0
      ? 0
      : (state.sourceCounts.get(userId) ?? 0) / state.attributedCount;
    best = Math.max(best, clamp(1 - share * voiceCount));
  }

  return best;
}

function likesScore(track: Track, context: ScoringContext): number {
  if (context.likedTrackIds.has(track.id)) return 1;
  return track.artists.some((a) => context.likedArtistIds.has(a.id)) ? 1 : 0;
}

function genreScore(track: Track, context: ScoringContext): number {
  const trackGenres = new Set(
    track.artists.flatMap((a) => context.genresByArtist.get(a.id) ?? [])
  );
  if (trackGenres.size === 0) return 0;

  const matches = Array.from(trackGenres).filter((g) => context.commonGenres.includes(g));
  return matches.length / trackGenres.size;
}

function diversityPenalty(track: Track, state: QueueState): number {
  const recentArtistIds = new Set(
    state.recentTracks.slice(-DIVERSITY_WINDOW).flatMap((t) => t.artists.map((a) => a.id))
  );
  const repeats = track.artists.filter((a) => recentArtistIds.has(a.id)).length;
  return repeats * DIVERSITY_PENALTY_PER_ARTIST;
}

function recordQueued(state: QueueState, queued: QueuedTrack): void {
  state.recentTracks.push(queued.track);
  if (queued.sourceUserIds.length === 0) return;

  state.attributedCount++;
  for (const userId of queued.sourceUserIds) {
    state.sourceCounts.set(userId, (state.sourceCounts.get(userId) ?? 0) + 1);
  }
}

function artistIdsOf(profile: TasteProfile): Set<string> {
  return new Set([
    ...profile.topArtists.map((a) => a.id),
    ...profile.topTracks.flatMap((t) => t.artists.map((a) => a.id)),
  ]);
}

function genresByArtist(profiles: TasteProfile[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const profile of profiles) {
    for (const artist of profile.topArtists) {
      if (artist.genres && artist.genres.length > 0) map.set(artist.id, artist.genres);
    }
  }
  return map;
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function percent(value: number): string {
  return `${(value * 100).toFixed(0)}%`;
}
