import { describe, it, expect, vi, afterEach } from 'vitest';
import { getServerSession, type Session as AuthSession } from 'next-auth';
import { POST } from '@/app/api/account/disconnect/route';
import { getStore } from '@/lib/session';
import { SessionService } from '@/lib/services/session.service';
import { broadcastToSession } from '@/lib/websocket/server';
import { createMockParticipant, createMockSession } from '../../../factories/session.factory';
import { createMockSpotifyTrack } from '../../../factories/spotify.factory';
import type { Session } from '@/types';

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('@/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session')>();
  const store = new actual.InMemoryStore();
  return { ...actual, getStore: () => store };
});
vi.mock('@/lib/websocket/server', () => ({ broadcastToSession: vi.fn() }));
vi.mock('@/lib/queue-background-regen', () => ({
  triggerBackgroundRegeneration: vi.fn(),
  cancelPendingRegeneration: vi.fn(),
}));

const ME = 'me';
const OTHER = 'other';

function signIn(userId: string | null) {
  const authSession: AuthSession | null = userId
    ? { user: { id: userId, spotifyId: userId }, accessToken: `${userId}-token`, expires: '2099-01-01' }
    : null;
  vi.mocked(getServerSession).mockResolvedValue(authSession);
}

async function saveSessionWith(userIds: string[]): Promise<Session> {
  const session = createMockSession({
    hostId: OTHER,
    djs: [OTHER],
    participants: userIds.map((userId) =>
      createMockParticipant({ userId, isHost: userId === OTHER, isDJ: userId === OTHER })
    ),
    suggestedTracks: userIds.map((userId) => ({
      track: createMockSpotifyTrack({ id: `${userId}-pick` }),
      userId,
      suggestedAt: Date.now(),
    })),
  });
  await getStore().set(session.id, session);
  return session;
}

describe('POST /api/account/disconnect', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns 401 when signed out', async () => {
    signIn(null);

    const response = await POST();

    expect(response.status).toBe(401);
  });

  it('leaves every session the user is in and deletes their picks', async () => {
    const first = await saveSessionWith([OTHER, ME]);
    const second = await saveSessionWith([OTHER, ME]);
    signIn(ME);

    const response = await POST();

    expect(response.status).toBe(200);
    for (const { id } of [first, second]) {
      const saved = await getStore().get(id);
      expect(saved?.participants.map((p) => p.userId)).toEqual([OTHER]);
      expect(saved?.suggestedTracks.map((s) => s.userId)).toEqual([OTHER]);
    }
    expect(broadcastToSession).toHaveBeenCalledWith(first.id, 'participant_left', ME);
    expect(broadcastToSession).toHaveBeenCalledWith(second.id, 'participant_left', ME);
  });

  it('leaves alone a session the index lists but the user already left', async () => {
    const left = await saveSessionWith([OTHER]);
    vi.spyOn(getStore(), 'getByUserId').mockResolvedValue([left]);
    const leave = vi.spyOn(SessionService.prototype, 'leaveSession');
    const unindex = vi.spyOn(getStore(), 'unindexUser');
    signIn(ME);

    const response = await POST();

    expect(response.status).toBe(200);
    expect(leave).not.toHaveBeenCalled();
    expect(unindex).toHaveBeenCalledWith(left.id, ME);
  });

  it('leaves, and keeps indexed until then, a session the user rejoined after the index was read', async () => {
    const rejoined = await saveSessionWith([OTHER, ME]);
    const staleCopy = { ...structuredClone(rejoined), participants: rejoined.participants.filter((p) => p.userId !== ME) };
    vi.spyOn(getStore(), 'getByUserId').mockResolvedValue([staleCopy]);
    const unindex = vi.spyOn(getStore(), 'unindexUser');
    signIn(ME);

    const response = await POST();

    expect(response.status).toBe(200);
    expect(unindex).toHaveBeenCalledTimes(1);
    expect((await getStore().get(rejoined.id))?.participants.map((p) => p.userId)).toEqual([OTHER]);
  });

  it('skips a session that disappears mid-loop', async () => {
    const gone = await saveSessionWith([OTHER, ME]);
    const kept = await saveSessionWith([OTHER, ME]);
    const original = SessionService.prototype.leaveSession;
    vi.spyOn(SessionService.prototype, 'leaveSession').mockImplementation(async function (
      this: SessionService,
      sessionId: string,
      userId: string
    ) {
      if (sessionId === gone.id) throw new Error('Session not found');
      return original.call(this, sessionId, userId);
    });
    signIn(ME);

    const response = await POST();

    expect(response.status).toBe(200);
    expect((await getStore().get(kept.id))?.participants.map((p) => p.userId)).toEqual([OTHER]);
  });

  it('tries every session and returns 500 when one leave fails', async () => {
    const broken = await saveSessionWith([OTHER, ME]);
    const kept = await saveSessionWith([OTHER, ME]);
    vi.spyOn(getStore(), 'getByUserId').mockResolvedValue([broken, kept]);
    const original = SessionService.prototype.leaveSession;
    vi.spyOn(SessionService.prototype, 'leaveSession').mockImplementation(async function (
      this: SessionService,
      sessionId: string,
      userId: string
    ) {
      if (sessionId === broken.id) throw new Error('Redis unavailable');
      return original.call(this, sessionId, userId);
    });
    signIn(ME);

    const response = await POST();

    expect(response.status).toBe(500);
    expect((await getStore().get(kept.id))?.participants.map((p) => p.userId)).toEqual([OTHER]);
  });
});
