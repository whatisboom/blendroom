import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ensurePlaybackMonitor, stopPlaybackMonitor } from '@/lib/playback/monitor';
import { syncWithDevice, type SyncOutcome } from '@/lib/utils/playback';
import { getPlaybackAccessToken } from '@/lib/playback/owner';
import { SpotifyTokenRevokedError } from '@/lib/spotify/token';
import { InMemoryStore } from '@/lib/session/memory-store';
import { createMockSession } from '../../factories/session.factory';

vi.mock('@/lib/utils/playback', () => ({ syncWithDevice: vi.fn() }));
vi.mock('@/lib/playback/owner', () => ({ getPlaybackAccessToken: vi.fn() }));

describe('ensurePlaybackMonitor', () => {
  const store = new InMemoryStore();
  const session = createMockSession({
    playbackOwner: { userId: 'host', accessToken: 'owner-token', refreshToken: 'rt', expiresAt: Date.now() + 3_600_000 },
    activeDeviceId: 'tv',
  });

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.mocked(syncWithDevice).mockReset();
    vi.mocked(getPlaybackAccessToken).mockReset().mockResolvedValue('owner-token');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await store.set(session.id, structuredClone(session));
  });

  afterEach(() => {
    stopPlaybackMonitor(session.id);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('skips its next ticks while a sync is still waiting on Spotify', async () => {
    let answer: () => void = () => {};
    vi.mocked(syncWithDevice).mockImplementationOnce(
      () => new Promise<SyncOutcome>((resolve) => { answer = () => resolve('ignored'); })
    );

    ensurePlaybackMonitor(session.id, store);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(syncWithDevice).toHaveBeenCalledTimes(1);

    answer();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(syncWithDevice).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['refuses the refresh token', () => vi.mocked(getPlaybackAccessToken).mockRejectedValue(new SpotifyTokenRevokedError())],
    ['answers 401', () => vi.mocked(syncWithDevice).mockRejectedValue({ statusCode: 401 })],
  ])('disconnects the playback account and stops when Spotify %s', async (_, failSpotify) => {
    failSpotify();

    ensurePlaybackMonitor(session.id, store);
    await vi.advanceTimersByTimeAsync(5_000);

    const saved = await store.get(session.id);
    expect(saved?.playbackOwner).toBeUndefined();
    expect(saved?.activeDeviceId).toBeUndefined();

    vi.mocked(getPlaybackAccessToken).mockClear();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(getPlaybackAccessToken).not.toHaveBeenCalled();
  });

  it('keeps the playback account when Spotify fails for another reason', async () => {
    vi.mocked(syncWithDevice).mockRejectedValue({ statusCode: 503 });

    ensurePlaybackMonitor(session.id, store);
    await vi.advanceTimersByTimeAsync(10_000);

    expect((await store.get(session.id))?.playbackOwner?.userId).toBe('host');
    expect(syncWithDevice).toHaveBeenCalledTimes(2);
  });
});
