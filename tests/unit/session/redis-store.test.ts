// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import Redis from 'ioredis';
import { RedisStore } from '@/lib/session/redis-store';
import { createMockParticipant, createMockSession } from '../../factories/session.factory';

vi.mock('ioredis', async () => ({ default: (await import('ioredis-mock')).default }));

describe('RedisStore', () => {
  it('drops a session from only the unindexed user', async () => {
    const store = new RedisStore();
    const session = createMockSession({
      participants: [
        createMockParticipant({ userId: 'user-1' }),
        createMockParticipant({ userId: 'user-2' }),
      ],
    });
    await store.set(session.id, session);

    await store.unindexUser(session.id, 'user-2');

    expect(await store.getByUserId('user-2')).toEqual([]);
    expect(await store.getByUserId('user-1')).toHaveLength(1);
  });

  it('prunes index entries whose session expired', async () => {
    const redis = new Redis();
    await redis.flushall();
    const store = new RedisStore();
    const session = createMockSession({
      participants: [createMockParticipant({ userId: 'user-1' })],
    });
    await store.set(session.id, session);
    await redis.del(`session:${session.id}`);

    expect(await store.getByUserId('user-1')).toEqual([]);
    expect(await redis.exists('user:user-1')).toBe(0);
  });

  it('overwrites a live session through setKeepingExpiry', async () => {
    const redis = new Redis();
    await redis.flushall();
    const store = new RedisStore();
    const session = createMockSession();
    await store.set(session.id, session);

    await store.setKeepingExpiry(session.id, { ...session, updatedAt: 42 });

    expect((await store.get(session.id))?.updatedAt).toBe(42);
  });

  it('does not recreate an expired session through setKeepingExpiry', async () => {
    const redis = new Redis();
    await redis.flushall();
    const store = new RedisStore();
    const session = createMockSession();

    await store.setKeepingExpiry(session.id, session);

    expect(await redis.exists(`session:${session.id}`)).toBe(0);
  });
});
