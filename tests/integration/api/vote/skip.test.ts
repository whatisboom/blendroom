import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { getServerSession, type Session as AuthSession } from 'next-auth';
import { POST as SkipPOST } from '@/app/api/vote/skip/route';
import { getStore } from '@/lib/session';
import { SpotifyService } from '@/lib/services/spotify.service';
import { broadcastToSession } from '@/lib/websocket/server';
import { createMockParticipant, createMockSession, createMockSessionSettings } from '../../../factories/session.factory';
import { createMockQueue } from '../../../factories/queue.factory';
import type { Session } from '@/types';

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('@/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session')>();
  const store = new actual.InMemoryStore();
  return { ...actual, getStore: () => store };
});
vi.mock('@/lib/services/spotify.service');
vi.mock('@/lib/websocket/server', () => ({ broadcastToSession: vi.fn() }));
vi.mock('@/lib/queue-auto-repopulate', () => ({ checkAndRepopulateQueue: vi.fn() }));

function signIn(userId: string | null) {
  const authSession: AuthSession | null = userId
    ? { user: { id: userId, spotifyId: userId }, accessToken: `${userId}-token`, expires: '2099-01-01' }
    : null;
  vi.mocked(getServerSession).mockResolvedValue(authSession);
}

async function saveSession(overrides?: Partial<Session>): Promise<Session> {
  const session = createMockSession({
    hostId: 'host',
    djs: ['host'],
    participants: ['host', 'g1', 'g2'].map((userId) =>
      createMockParticipant({ userId, isHost: userId === 'host', isDJ: userId === 'host' })
    ),
    settings: createMockSessionSettings({ voteToSkip: true, skipThreshold: 2 }),
    activeDeviceId: 'tv',
    playbackOwner: { userId: 'host', accessToken: 'owner-token', refreshToken: 'rt', expiresAt: Date.now() + 3_600_000 },
    queue: createMockQueue(['b', 'c']),
    nowPlaying: { trackId: 'a', startedAt: Date.now() - 60_000 },
    playedTracks: ['a'],
    ...overrides,
  });
  await getStore().set(session.id, session);
  return session;
}

function vote(sessionId: string, trackId = 'a') {
  return SkipPOST(
    new NextRequest('https://dev.local:3000/api/vote/skip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, trackId }),
    })
  );
}

describe('POST /api/vote/skip', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns 401 when not signed in', async () => {
    signIn(null);
    expect((await vote('x')).status).toBe(401);
  });

  it('refuses people outside the session', async () => {
    const session = await saveSession();
    signIn('stranger');
    expect((await vote(session.id)).status).toBe(403);
  });

  it('returns 400 when vote to skip is off', async () => {
    const session = await saveSession({ settings: createMockSessionSettings({ voteToSkip: false }) });
    signIn('g1');
    expect((await vote(session.id)).status).toBe(400);
  });

  it('rejects votes for a track that is no longer playing', async () => {
    const session = await saveSession();
    signIn('g1');
    expect((await vote(session.id, 'old')).status).toBe(409);
  });

  it('counts one vote per guest per track', async () => {
    const session = await saveSession();
    signIn('g1');
    await vote(session.id);

    const response = await vote(session.id);

    expect(response.status).toBe(400);
  });

  it('records a vote below the threshold without touching playback', async () => {
    const session = await saveSession();
    signIn('g1');

    const data = await (await vote(session.id)).json();

    expect(data).toMatchObject({ skipped: false, voteCount: 1, threshold: 2 });
    expect(SpotifyService.prototype.play).not.toHaveBeenCalled();
    expect(broadcastToSession).toHaveBeenCalledWith(session.id, 'vote_updated', { type: 'skip', count: 1, threshold: 2 });
  });

  it('skips on the session device, not the voter\u2019s, once the threshold is reached', async () => {
    const session = await saveSession();
    signIn('g1');
    await vote(session.id);
    signIn('g2');

    const data = await (await vote(session.id)).json();

    expect(data).toMatchObject({ skipped: true, voteCount: 2 });
    expect(vi.mocked(SpotifyService).mock.calls.map((call) => call[0])).not.toContain('g2-token');
    expect(SpotifyService.prototype.play).toHaveBeenCalledWith('tv', ['spotify:track:b', 'spotify:track:c']);
    const saved = await getStore().get(session.id);
    expect(saved?.nowPlaying?.trackId).toBe('b');
    expect(saved?.votes.skip).toEqual([]);
  });
});
