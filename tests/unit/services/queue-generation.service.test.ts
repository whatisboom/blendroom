import { describe, it, expect } from 'vitest';
import { QueueGenerationService } from '@/lib/services/queue-generation.service';
import { buildSessionProfile } from '@/lib/services/taste-analysis.service';
import { createMockSession, createMockParticipant } from '../../factories/session.factory';
import { createMockSpotifyTrack } from '../../factories/spotify.factory';
import type { QueueItem, Session, TasteProfile, Track } from '@/types';

const service = new QueueGenerationService(() => 0);

const track = (id: string): Track => createMockSpotifyTrack({ id });

const profile = (userId: string, ids: string[]): TasteProfile => ({
  userId,
  topTracks: ids.map(track),
  topArtists: [],
  topGenres: [],
  lastUpdated: 0,
});

const queued = (id: string, addedBy = 'algorithm'): QueueItem => ({
  track: track(id),
  position: 0,
  addedBy,
  addedAt: 0,
  isStable: false,
});

const sessionWith = (profiles: TasteProfile[], overrides: Partial<Session> = {}): Session =>
  createMockSession({
    participants: [
      ...profiles.map((p) => createMockParticipant({ userId: p.userId, sharesTaste: true })),
      createMockParticipant({ userId: 'guest' }),
    ],
    profile: buildSessionProfile(profiles),
    ...overrides,
  });

const ids = (queue: QueueItem[]) => queue.map((item) => item.track.id);

describe('QueueGenerationService.regenerateQueue', () => {
  it('fills the queue from participants\u2019 top tracks', () => {
    const session = sessionWith([profile('alice', ['a1', 'a2']), profile('bob', ['b1'])]);

    const queue = service.regenerateQueue(session, 20);

    expect(ids(queue).sort()).toEqual(['a1', 'a2', 'b1']);
    expect(queue.find((q) => q.track.id === 'b1')?.sourceUserIds).toEqual(['bob']);
    expect(queue.every((q) => q.addedBy === 'algorithm')).toBe(true);
  });

  it('stops at the requested size', () => {
    const session = sessionWith([profile('alice', ['a1', 'a2', 'a3', 'a4', 'a5'])]);

    expect(service.regenerateQueue(session, 3)).toHaveLength(3);
  });

  it('keeps the stable head and tracks people added, and replaces the rest', () => {
    const session = sessionWith([profile('alice', ['a1', 'a2'])], {
      queue: [
        queued('s1'), queued('s2'), queued('s3'),
        queued('old-algorithm-pick'),
        queued('dj-pick', 'dj-user'),
      ],
    });

    const queue = service.regenerateQueue(session, 20);

    expect(ids(queue).slice(0, 4)).toEqual(['s1', 's2', 's3', 'dj-pick']);
    expect(ids(queue)).not.toContain('old-algorithm-pick');
    expect(ids(queue).slice(4).sort()).toEqual(['a1', 'a2']);
  });

  it('marks the first three as stable and numbers positions', () => {
    const session = sessionWith([profile('alice', ['a1', 'a2', 'a3', 'a4'])]);

    const queue = service.regenerateQueue(session, 20);

    expect(queue.map((q) => q.position)).toEqual([0, 1, 2, 3]);
    expect(queue.map((q) => q.isStable)).toEqual([true, true, true, false]);
  });

  it('never re-queues played tracks or tracks already kept', () => {
    const session = sessionWith([profile('alice', ['played', 'kept', 'fresh'])], {
      playedTracks: ['played'],
      queue: [queued('kept')],
    });

    expect(ids(service.regenerateQueue(session, 20))).toEqual(['kept', 'fresh']);
  });

  it('includes guest suggestions and liked tracks in the pool', () => {
    const session = sessionWith([profile('alice', ['a1'])], {
      suggestedTracks: [{ track: track('suggested'), userId: 'guest', suggestedAt: 0 }],
      likedTracks: [track('liked')],
      votes: { skip: [], like: [{ userId: 'guest', trackId: 'liked', timestamp: 0 }] },
    });

    const queue = service.regenerateQueue(session, 20);

    expect(ids(queue).sort()).toEqual(['a1', 'liked', 'suggested']);
    expect(queue.find((q) => q.track.id === 'suggested')?.sourceUserIds).toEqual(['guest']);
  });

  it('builds an empty queue when nobody shared taste or suggested anything', () => {
    const session = sessionWith([]);

    expect(service.regenerateQueue(session, 20)).toEqual([]);
  });
});
