import { describe, it, expect } from 'vitest';
import { buildScoringContext, selectTracks } from '@/lib/algorithm/scoring';
import { buildCandidatePool, type Candidate } from '@/lib/algorithm/candidates';
import { buildSessionProfile } from '@/lib/services/taste-analysis.service';
import { createMockSession, createMockParticipant } from '../../factories/session.factory';
import { createMockSpotifyArtist, createMockSpotifyTrack } from '../../factories/spotify.factory';
import type { Session, SpotifyArtist, TasteProfile, Track } from '@/types';

const noJitter = () => 0;

const artist = (id: string, genres?: string[]): SpotifyArtist =>
  createMockSpotifyArtist({ id, ...(genres ? { genres } : {}) });

const track = (id: string, artistId = `artist-${id}`): Track =>
  createMockSpotifyTrack({ id, artists: [artist(artistId)] });

const profile = (userId: string, topTracks: Track[], topArtists: SpotifyArtist[] = []): TasteProfile => ({
  userId,
  topTracks,
  topArtists,
  topGenres: Array.from(new Set(topArtists.flatMap((a) => a.genres ?? []))),
  lastUpdated: 0,
});

const sessionWith = (profiles: TasteProfile[], overrides: Partial<Session> = {}): Session =>
  createMockSession({
    participants: profiles.map((p) => createMockParticipant({ userId: p.userId, sharesTaste: true })),
    profile: buildSessionProfile(profiles),
    ...overrides,
  });

const pick = (session: Session, count: number, queued: Candidate[] = []) => {
  const candidates = buildCandidatePool(session, new Set(queued.map((q) => q.track.id)));
  const context = buildScoringContext(session, candidates, noJitter);
  return selectTracks(candidates, context, queued, count);
};

describe('scoring', () => {
  it('ranks a track several participants love above one only a single person loves', () => {
    const shared = track('shared');
    const session = sessionWith([
      profile('alice', [track('alice-only'), shared]),
      profile('bob', [shared]),
    ]);

    const [first] = pick(session, 1);

    expect(first.track.id).toBe('shared');
    expect(first.sourceUserIds.sort()).toEqual(['alice', 'bob']);
  });

  it('gives partial overlap credit when only the artist is a shared favorite', () => {
    const session = sessionWith([
      profile('alice', [track('a-fav', 'common-artist'), track('a-other')]),
      profile('bob', [], [artist('common-artist')]),
    ]);

    const scored = pick(session, 2);

    expect(scored[0].track.id).toBe('a-fav');
    expect(scored[0].reasons).toContain('Overlap: 75%');
    expect(scored[1].reasons).toContain('Overlap: 50%');
  });

  it('favors participants who are under-represented in the queue', () => {
    const session = sessionWith([
      profile('alice', [track('a1'), track('a2'), track('a3')]),
      profile('bob', [track('b1'), track('b2'), track('b3')]),
    ]);
    const alreadyQueued: Candidate[] = [
      { track: track('q1'), sourceUserIds: ['alice'] },
      { track: track('q2'), sourceUserIds: ['alice'] },
    ];

    const [first] = pick(session, 1, alreadyQueued);

    expect(first.sourceUserIds).toEqual(['bob']);
  });

  it('alternates between participants within one batch', () => {
    const session = sessionWith([
      profile('alice', [track('a1'), track('a2')]),
      profile('bob', [track('b1'), track('b2')]),
    ]);

    const owners = pick(session, 4).map((s) => s.sourceUserIds[0]);

    expect(owners[0]).not.toBe(owners[1]);
    expect(owners.filter((o) => o === 'alice')).toHaveLength(2);
  });

  it('boosts artists of liked tracks', () => {
    const liked = track('liked', 'loved-artist');
    const session = sessionWith(
      [profile('alice', [track('plain'), track('same-artist', 'loved-artist')])],
      {
        likedTracks: [liked],
        votes: { skip: [], like: [{ userId: 'alice', trackId: 'liked', timestamp: 0 }] },
      }
    );

    const scored = pick(session, 3);
    const sameArtist = scored.find((s) => s.track.id === 'same-artist');

    expect(sameArtist?.reasons).toContain('Likes: 100%');
    expect(scored.findIndex((s) => s.track.id === 'same-artist'))
      .toBeLessThan(scored.findIndex((s) => s.track.id === 'plain'));
  });

  it('scores genre only when the session has genre data', () => {
    const withGenres = sessionWith([
      profile('alice', [track('rock-song', 'rock-artist')], [artist('rock-artist', ['rock'])]),
    ]);
    const withoutGenres = sessionWith([profile('alice', [track('song')])]);

    expect(pick(withGenres, 1)[0].reasons).toContain('Genre: 100%');
    expect(pick(withoutGenres, 1)[0].reasons.some((r) => r.startsWith('Genre'))).toBe(false);
    expect(pick(withoutGenres, 1)[0].score).toBeCloseTo(0.6 + 0.2);
  });

  it('penalizes an artist that was just queued', () => {
    const session = sessionWith([
      profile('alice', [track('repeat', 'same-artist'), track('fresh')]),
    ]);
    const queued: Candidate[] = [{ track: track('q1', 'same-artist'), sourceUserIds: [] }];

    const scored = pick(session, 2, queued);

    expect(scored[0].track.id).toBe('fresh');
    expect(scored[1].reasons).toContain('Diversity penalty: -30%');
  });

  it('ignores taste data of people no longer in the session', () => {
    const session = sessionWith([profile('alice', [track('a1')]), profile('gone', [track('g1')])]);
    session.participants = session.participants.filter((p) => p.userId !== 'gone');

    expect(pick(session, 5).map((s) => s.track.id)).toEqual(['a1']);
  });
});
