import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ensurePlaybackMonitor, stopPlaybackMonitor } from '@/lib/playback/monitor';
import { syncWithDevice, type SyncOutcome } from '@/lib/utils/playback';
import { InMemoryStore } from '@/lib/session/memory-store';
import { createMockSession } from '../../factories/session.factory';

vi.mock('@/lib/utils/playback', () => ({ syncWithDevice: vi.fn() }));
vi.mock('@/lib/playback/owner', () => ({
  getPlaybackAccessToken: vi.fn().mockResolvedValue('owner-token'),
}));

describe('ensurePlaybackMonitor', () => {
  const store = new InMemoryStore();
  const session = createMockSession({
    playbackOwner: { userId: 'host', accessToken: 'owner-token', refreshToken: 'rt', expiresAt: Date.now() + 3_600_000 },
  });

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.mocked(syncWithDevice).mockReset();
    await store.set(session.id, session);
  });

  afterEach(() => {
    stopPlaybackMonitor(session.id);
    vi.useRealTimers();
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
});
