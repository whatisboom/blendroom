import { beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveAndNotify } from '@/lib/services/leave-and-notify';
import { SessionService } from '@/lib/services/session.service';
import { InMemoryStore } from '@/lib/session/memory-store';
import { broadcastToSession } from '@/lib/websocket/server';
import { cancelPendingRegeneration, triggerBackgroundRegeneration } from '@/lib/queue-background-regen';
import { createMockSession } from '../../factories/session.factory';

vi.mock('@/lib/websocket/server', () => ({
  broadcastToSession: vi.fn(),
}));

vi.mock('@/lib/queue-background-regen', () => ({
  triggerBackgroundRegeneration: vi.fn(),
  cancelPendingRegeneration: vi.fn(),
}));

describe('leaveAndNotify', () => {
  let store: InMemoryStore;
  let sessionService: SessionService;

  beforeEach(() => {
    vi.clearAllMocks();
    store = new InMemoryStore();
    sessionService = new SessionService(store, 'access-token');
    vi.spyOn(sessionService, 'leaveSession').mockResolvedValue();
  });

  it('notifies the session and regenerates the queue when participants remain', async () => {
    const session = createMockSession();
    await store.set(session.id, session);

    await leaveAndNotify(store, sessionService, session.id, 'user-1');

    expect(sessionService.leaveSession).toHaveBeenCalledWith(session.id, 'user-1');
    expect(broadcastToSession).toHaveBeenCalledWith(session.id, 'participant_left', 'user-1');
    expect(triggerBackgroundRegeneration).toHaveBeenCalledWith(session.id, store);
    expect(cancelPendingRegeneration).not.toHaveBeenCalled();
  });

  it('cancels pending regeneration when the session is gone', async () => {
    await leaveAndNotify(store, sessionService, 'session-1', 'user-1');

    expect(broadcastToSession).toHaveBeenCalledWith('session-1', 'participant_left', 'user-1');
    expect(cancelPendingRegeneration).toHaveBeenCalledWith('session-1');
    expect(triggerBackgroundRegeneration).not.toHaveBeenCalled();
  });
});
