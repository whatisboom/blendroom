import { describe, it, expect, vi, beforeEach } from 'vitest';
import { InMemoryStore } from '@/lib/session';
import { SpotifyService } from '@/lib/services/spotify.service';
import { refreshSpotifyToken } from '@/lib/spotify/token';
import { getPlaybackAccessToken } from '@/lib/playback/owner';
import { withSessionLock } from '@/lib/playback/lock';
import { handleTrackChange, playQueueFrom, RESYNC_GRACE_MS } from '@/lib/utils/playback';
import { createMockSession } from '../../factories/session.factory';
import { createMockQueue } from '../../factories/queue.factory';
import type { Session } from '@/types';

vi.mock('@/lib/services/spotify.service');
vi.mock('@/lib/spotify/token', () => ({ refreshSpotifyToken: vi.fn() }));
vi.mock('@/lib/websocket/server', () => ({ broadcastToSession: vi.fn() }));
vi.mock('@/lib/queue-auto-repopulate', () => ({ checkAndRepopulateQueue: vi.fn() }));

const NOW = Date.now();

function playingSession(overrides?: Partial<Session>): Session {
  return createMockSession({
    activeDeviceId: 'tv',
    playbackOwner: { userId: 'host', accessToken: 'owner-token', refreshToken: 'rt', expiresAt: NOW + 3_600_000 },
    queue: createMockQueue(['b', 'c', 'd']),
    nowPlaying: { trackId: 'a', startedAt: NOW - 60_000 },
    playedTracks: ['a'],
    ...overrides,
  });
}

describe('playQueueFrom', () => {
  beforeEach(() => vi.clearAllMocks());

  it('replaces the device\u2019s play list with the session queue from the chosen position', async () => {
    const store = new InMemoryStore();
    const session = playingSession({ votes: { skip: [{ userId: 'g', trackId: 'a', timestamp: 1 }], like: [] } });

    await playQueueFrom(session, store, 'owner-token', 1, NOW);

    expect(SpotifyService.prototype.play).toHaveBeenCalledWith('tv', ['spotify:track:c', 'spotify:track:d']);
    const saved = await store.get(session.id);
    expect(saved?.nowPlaying).toEqual({ trackId: 'c', startedAt: NOW });
    expect(saved?.playedTracks).toEqual(['a', 'b', 'c']);
    expect(saved?.queue.map((item) => item.track.id)).toEqual(['d']);
    expect(saved?.votes.skip).toEqual([]);
  });
});

describe('handleTrackChange', () => {
  beforeEach(() => vi.clearAllMocks());

  it('ignores reports of the track that is already playing', async () => {
    const store = new InMemoryStore();
    const session = playingSession();

    expect(await handleTrackChange(session, store, 'owner-token', 'a', NOW)).toBe('ignored');
    expect(session.queue).toHaveLength(3);
  });

  it('advances the queue when the device reaches the next queued track', async () => {
    const store = new InMemoryStore();
    const session = playingSession();

    expect(await handleTrackChange(session, store, 'owner-token', 'b', NOW)).toBe('advanced');
    expect(SpotifyService.prototype.play).not.toHaveBeenCalled();
    const saved = await store.get(session.id);
    expect(saved?.nowPlaying?.trackId).toBe('b');
    expect(saved?.queue.map((item) => item.track.id)).toEqual(['c', 'd']);
  });

  it('puts the session queue back on the device when it plays something else', async () => {
    const store = new InMemoryStore();
    const session = playingSession();

    expect(await handleTrackChange(session, store, 'owner-token', 'stale', NOW)).toBe('resynced');
    expect(SpotifyService.prototype.play).toHaveBeenCalledWith('tv', [
      'spotify:track:b',
      'spotify:track:c',
      'spotify:track:d',
    ]);
  });

  it('waits out Spotify reporting the previous track right after a play', async () => {
    const store = new InMemoryStore();
    const session = playingSession({ nowPlaying: { trackId: 'a', startedAt: NOW - RESYNC_GRACE_MS + 1 } });

    expect(await handleTrackChange(session, store, 'owner-token', 'stale', NOW)).toBe('ignored');
    expect(SpotifyService.prototype.play).not.toHaveBeenCalled();
  });

  it('advances once when every participant reports the same change at the same time', async () => {
    const store = new InMemoryStore();
    await store.set('s1', playingSession({ id: 's1' }));

    const report = () =>
      withSessionLock('s1', async () => {
        const current = await store.get('s1');
        return handleTrackChange(current!, store, 'owner-token', 'b', NOW);
      });
    const outcomes = await Promise.all([report(), report(), report()]);

    expect(outcomes.filter((o) => o === 'advanced')).toHaveLength(1);
    expect((await store.get('s1'))?.queue.map((item) => item.track.id)).toEqual(['c', 'd']);
  });
});

describe('getPlaybackAccessToken', () => {
  beforeEach(() => vi.clearAllMocks());

  it('is null until a DJ connects a device', async () => {
    const store = new InMemoryStore();
    expect(await getPlaybackAccessToken(createMockSession(), store, NOW)).toBeNull();
  });

  it('uses the stored token while it is valid', async () => {
    const store = new InMemoryStore();
    expect(await getPlaybackAccessToken(playingSession(), store, NOW)).toBe('owner-token');
    expect(refreshSpotifyToken).not.toHaveBeenCalled();
  });

  it('refreshes an expiring token and saves it for the next request', async () => {
    const store = new InMemoryStore();
    const session = playingSession({
      playbackOwner: { userId: 'host', accessToken: 'old', refreshToken: 'rt', expiresAt: NOW + 1_000 },
    });
    await store.set(session.id, session);
    vi.mocked(refreshSpotifyToken).mockResolvedValue({
      accessToken: 'new',
      refreshToken: 'rt2',
      expiresAt: NOW + 3_600_000,
    });

    expect(await getPlaybackAccessToken(session, store, NOW)).toBe('new');
    expect(refreshSpotifyToken).toHaveBeenCalledWith('rt', NOW);
    expect((await store.get(session.id))?.playbackOwner).toEqual({
      userId: 'host',
      accessToken: 'new',
      refreshToken: 'rt2',
      expiresAt: NOW + 3_600_000,
    });
  });
});
