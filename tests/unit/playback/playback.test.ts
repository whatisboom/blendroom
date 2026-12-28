import { describe, it, expect, vi, beforeEach } from 'vitest';
import { InMemoryStore } from '@/lib/session';
import { SpotifyService } from '@/lib/services/spotify.service';
import { refreshSpotifyToken } from '@/lib/spotify/token';
import { getPlaybackAccessToken } from '@/lib/playback/owner';
import { withSessionLock } from '@/lib/session/lock';
import { playQueueFrom, skipCurrentTrack, syncWithDevice, RESYNC_GRACE_MS } from '@/lib/utils/playback';
import { SESSION_TTL_SECONDS } from '@/lib/constants';
import { createMockSession } from '../../factories/session.factory';
import { createMockQueue } from '../../factories/queue.factory';
import { createMockSpotifyDevice, createMockSpotifyTrack } from '../../factories/spotify.factory';
import type { PlaybackState, Session } from '@/types';

vi.mock('@/lib/services/spotify.service');
vi.mock('@/lib/spotify/token', () => ({ refreshSpotifyToken: vi.fn() }));
vi.mock('@/lib/websocket/server', () => ({ broadcastToSession: vi.fn() }));
vi.mock('@/lib/queue-auto-repopulate', () => ({ checkAndRepopulateQueue: vi.fn() }));

const NOW = Date.now();
const longLivedOwner = { userId: 'host', accessToken: 'owner-token', refreshToken: 'rt', expiresAt: NOW + 2 * SESSION_TTL_SECONDS * 1000 };

function playingSession(overrides?: Partial<Session>): Session {
  return createMockSession({
    activeDeviceId: 'tv',
    activeDeviceName: 'Living Room TV',
    playbackOwner: { userId: 'host', accessToken: 'owner-token', refreshToken: 'rt', expiresAt: NOW + 3_600_000 },
    queue: createMockQueue(['b', 'c', 'd', 'e', 'f']),
    nowPlaying: { trackId: 'a', startedAt: NOW - 60_000 },
    deviceUpcoming: ['b', 'c', 'd'],
    playedTracks: ['a'],
    ...overrides,
  });
}

function deviceReports(trackId: string, options: { deviceId?: string; deviceName?: string; isPlaying?: boolean } = {}) {
  const state: PlaybackState = {
    is_playing: options.isPlaying ?? true,
    progress_ms: 1000,
    item: createMockSpotifyTrack({ id: trackId }),
    device: createMockSpotifyDevice({ id: options.deviceId ?? 'tv', name: options.deviceName ?? 'Living Room TV' }),
    shuffle_state: false,
    repeat_state: 'off',
  };
  vi.mocked(SpotifyService.prototype.getPlaybackState).mockResolvedValue(state);
}

beforeEach(() => vi.clearAllMocks());

describe('playQueueFrom', () => {
  it('gives the device only the chosen track and the stable tracks after it', async () => {
    const store = new InMemoryStore();
    const session = playingSession({ votes: { skip: [{ userId: 'g', trackId: 'a', timestamp: 1 }], like: [] } });
    deviceReports('c');

    await playQueueFrom(session, store, 'owner-token', 1, NOW);

    expect(SpotifyService.prototype.play).toHaveBeenCalledWith('tv', [
      'spotify:track:c',
      'spotify:track:d',
      'spotify:track:e',
      'spotify:track:f',
    ]);
    const saved = await store.get(session.id);
    expect(saved?.nowPlaying).toEqual({ trackId: 'c', startedAt: NOW });
    expect(saved?.deviceUpcoming).toEqual(['d', 'e', 'f']);
    expect(saved?.playedTracks).toEqual(['a', 'b', 'c']);
    expect(saved?.votes.skip).toEqual([]);
  });
});

describe('syncWithDevice', () => {
  it('ignores the device still playing the current track', async () => {
    const store = new InMemoryStore();
    const session = playingSession();
    deviceReports('a');

    expect(await syncWithDevice(session, store, 'owner-token', NOW)).toBe('ignored');
    expect(session.queue).toHaveLength(5);
  });

  it('advances the queue when the device reaches the next queued track', async () => {
    const store = new InMemoryStore();
    const session = playingSession();
    await store.set(session.id, session);
    deviceReports('b');

    expect(await syncWithDevice(session, store, 'owner-token', NOW)).toBe('advanced');
    expect(SpotifyService.prototype.play).not.toHaveBeenCalled();
    const saved = await store.get(session.id);
    expect(saved?.nowPlaying?.trackId).toBe('b');
    expect(saved?.deviceUpcoming).toEqual(['c', 'd']);
    expect(saved?.queue.map((item) => item.track.id)).toEqual(['c', 'd', 'e', 'f']);
  });

  it('hands the device the next track through Spotify\u2019s queue once it has played everything it was given', async () => {
    const store = new InMemoryStore();
    const session = playingSession({ deviceUpcoming: ['b'] });
    await store.set(session.id, session);
    deviceReports('b');

    await syncWithDevice(session, store, 'owner-token', NOW);

    expect(SpotifyService.prototype.addToQueue).toHaveBeenCalledWith('spotify:track:c', 'tv');
    expect((await store.get(session.id))?.deviceUpcoming).toEqual(['c']);
  });

  it('still saves the advance when Spotify refuses to queue the next track', async () => {
    const store = new InMemoryStore();
    const session = playingSession({ deviceUpcoming: ['b'] });
    await store.set(session.id, session);
    deviceReports('b');
    vi.mocked(SpotifyService.prototype.addToQueue).mockRejectedValueOnce(new Error('Spotify unavailable'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(await syncWithDevice(structuredClone(session), store, 'owner-token', NOW)).toBe('advanced');

    const saved = await store.get(session.id);
    expect(saved?.nowPlaying?.trackId).toBe('b');
    expect(saved?.queue.map((item) => item.track.id)).toEqual(['c', 'd', 'e', 'f']);
    expect(saved?.deviceUpcoming).toEqual([]);
  });

  it('queues the next track on a later sync after an earlier attempt failed', async () => {
    const store = new InMemoryStore();
    const session = playingSession({ nowPlaying: { trackId: 'b', startedAt: NOW - 60_000 }, queue: createMockQueue(['c', 'd']), deviceUpcoming: [] });
    await store.set(session.id, session);
    deviceReports('b');

    expect(await syncWithDevice(session, store, 'owner-token', NOW)).toBe('ignored');

    expect(SpotifyService.prototype.addToQueue).toHaveBeenCalledWith('spotify:track:c', 'tv');
    expect((await store.get(session.id))?.deviceUpcoming).toEqual(['c']);
  });

  it('puts the session queue back on the device when it plays something else', async () => {
    const store = new InMemoryStore();
    const session = playingSession();
    deviceReports('stale');

    expect(await syncWithDevice(session, store, 'owner-token', NOW)).toBe('resynced');
    expect(SpotifyService.prototype.play).toHaveBeenCalledWith('tv', [
      'spotify:track:b',
      'spotify:track:c',
      'spotify:track:d',
      'spotify:track:e',
    ]);
  });

  it('leaves the owner\u2019s own listening on another device alone', async () => {
    const store = new InMemoryStore();
    const session = playingSession();
    deviceReports('podcast', { deviceId: 'phone', deviceName: 'Phone' });

    expect(await syncWithDevice(session, store, 'owner-token', NOW)).toBe('ignored');
    expect(SpotifyService.prototype.play).not.toHaveBeenCalled();
  });

  it('waits out Spotify reporting the previous track right after a play', async () => {
    const store = new InMemoryStore();
    const session = playingSession({ nowPlaying: { trackId: 'a', startedAt: NOW - RESYNC_GRACE_MS + 1 } });
    deviceReports('stale');

    expect(await syncWithDevice(session, store, 'owner-token', NOW)).toBe('ignored');
    expect(SpotifyService.prototype.play).not.toHaveBeenCalled();
  });

  it('does nothing until a DJ has started the session queue', async () => {
    const store = new InMemoryStore();
    const session = playingSession({ nowPlaying: undefined });
    deviceReports('owner-music');

    expect(await syncWithDevice(session, store, 'owner-token', NOW)).toBe('ignored');
    expect(SpotifyService.prototype.play).not.toHaveBeenCalled();
  });

  it('does not extend the session expiry when the device moves to the next track', async () => {
    let now = NOW;
    const store = new InMemoryStore(() => now);
    const session = playingSession({ playbackOwner: longLivedOwner });
    await store.set(session.id, session);
    deviceReports('b');

    now = NOW + SESSION_TTL_SECONDS * 1000 - 1;
    expect(await syncWithDevice(structuredClone(session), store, 'owner-token', now)).toBe('advanced');

    now = NOW + SESSION_TTL_SECONDS * 1000;
    expect(await store.get(session.id)).toBeNull();
  });

  it('does not extend the session expiry when it puts the session queue back on the device', async () => {
    let now = NOW;
    const store = new InMemoryStore(() => now);
    const session = playingSession({ playbackOwner: longLivedOwner });
    await store.set(session.id, session);
    deviceReports('stale');

    now = NOW + SESSION_TTL_SECONDS * 1000 - 1;
    expect(await syncWithDevice(structuredClone(session), store, 'owner-token', now)).toBe('resynced');

    now = NOW + SESSION_TTL_SECONDS * 1000;
    expect(await store.get(session.id)).toBeNull();
  });

  it('advances once when several syncs run at the same time', async () => {
    const store = new InMemoryStore();
    await store.set('s1', playingSession({ id: 's1' }));
    deviceReports('b');

    const sync = () =>
      withSessionLock('s1', async () => {
        const current = await store.get('s1');
        return syncWithDevice(current!, store, 'owner-token', NOW);
      });
    const outcomes = await Promise.all([sync(), sync(), sync()]);

    expect(outcomes.filter((o) => o === 'advanced')).toHaveLength(1);
    expect((await store.get('s1'))?.queue.map((item) => item.track.id)).toEqual(['c', 'd', 'e', 'f']);
  });
});

describe('skipCurrentTrack', () => {
  it('lets the device move to its next track when that is the next queued track', async () => {
    const store = new InMemoryStore();
    const session = playingSession();
    deviceReports('b');

    await skipCurrentTrack(session, store, 'owner-token', NOW);

    expect(SpotifyService.prototype.skipToNext).toHaveBeenCalledWith('tv');
    expect(SpotifyService.prototype.play).not.toHaveBeenCalled();
    expect((await store.get(session.id))?.nowPlaying?.trackId).toBe('b');
  });

  it('plays the queue when the device\u2019s next track is not the next queued track', async () => {
    const store = new InMemoryStore();
    const session = playingSession({ deviceUpcoming: ['x'] });
    deviceReports('b');

    await skipCurrentTrack(session, store, 'owner-token', NOW);

    expect(SpotifyService.prototype.skipToNext).not.toHaveBeenCalled();
    expect(SpotifyService.prototype.play).toHaveBeenCalled();
  });
});

describe('getPlaybackAccessToken', () => {
  it('is null until a DJ connects a device', async () => {
    expect(await getPlaybackAccessToken(createMockSession(), new InMemoryStore(), NOW)).toBeNull();
  });

  it('uses the stored token while it is valid', async () => {
    expect(await getPlaybackAccessToken(playingSession(), new InMemoryStore(), NOW)).toBe('owner-token');
    expect(refreshSpotifyToken).not.toHaveBeenCalled();
  });

  it('refreshes an expiring token and saves it for the next request', async () => {
    const store = new InMemoryStore();
    const session = playingSession({
      playbackOwner: { userId: 'host', accessToken: 'old', refreshToken: 'rt', expiresAt: NOW + 1_000 },
    });
    await store.set(session.id, session);
    vi.mocked(refreshSpotifyToken).mockResolvedValue({ accessToken: 'new', refreshToken: 'rt2', expiresAt: NOW + 3_600_000 });

    expect(await getPlaybackAccessToken(session, store, NOW)).toBe('new');
    expect((await store.get(session.id))?.playbackOwner).toEqual({
      userId: 'host',
      accessToken: 'new',
      refreshToken: 'rt2',
      expiresAt: NOW + 3_600_000,
    });
  });

  it('does not extend the session expiry when it saves a refreshed token', async () => {
    let now = NOW;
    const store = new InMemoryStore(() => now);
    const session = playingSession({
      playbackOwner: { userId: 'host', accessToken: 'old', refreshToken: 'rt', expiresAt: NOW + 1_000 },
    });
    await store.set(session.id, session);
    vi.mocked(refreshSpotifyToken).mockResolvedValue({ accessToken: 'new', refreshToken: 'rt2', expiresAt: NOW + 3_600_000 });

    now = NOW + SESSION_TTL_SECONDS * 1000 - 1;
    await getPlaybackAccessToken({ ...session }, store, now);

    now = NOW + SESSION_TTL_SECONDS * 1000;
    expect(await store.get(session.id)).toBeNull();
  });

  it('does not write a refreshed token back once the owner has left', async () => {
    const store = new InMemoryStore();
    const stale = playingSession({
      playbackOwner: { userId: 'host', accessToken: 'old', refreshToken: 'rt', expiresAt: NOW + 1_000 },
    });
    await store.set(stale.id, { ...stale, playbackOwner: undefined });
    vi.mocked(refreshSpotifyToken).mockResolvedValue({ accessToken: 'new', refreshToken: 'rt2', expiresAt: NOW + 3_600_000 });

    await getPlaybackAccessToken(stale, store, NOW);

    expect((await store.get(stale.id))?.playbackOwner).toBeUndefined();
  });
});
