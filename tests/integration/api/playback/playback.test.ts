import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { getServerSession, type Session as AuthSession } from 'next-auth';
import { getToken } from 'next-auth/jwt';
import { GET as StateGET } from '@/app/api/playback/state/route';
import { POST as PlayPOST } from '@/app/api/playback/play/route';
import { POST as PausePOST } from '@/app/api/playback/pause/route';
import { POST as SkipPOST } from '@/app/api/playback/skip/route';
import { POST as PlayFromQueuePOST } from '@/app/api/playback/play-from-queue/route';
import { POST as TrackChangePOST } from '@/app/api/playback/track-change/route';
import { POST as InitPOST } from '@/app/api/playback/init/route';
import { getStore } from '@/lib/session';
import { SpotifyService } from '@/lib/services/spotify.service';
import { refreshSpotifyToken } from '@/lib/spotify/token';
import { withSessionLock } from '@/lib/session/lock';
import { createMockParticipant, createMockSession } from '../../../factories/session.factory';
import { createMockQueue } from '../../../factories/queue.factory';
import { createMockSpotifyDevice, createMockSpotifyTrack } from '../../../factories/spotify.factory';
import type { PlaybackState, Session } from '@/types';

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('next-auth/jwt', () => ({ getToken: vi.fn() }));
vi.mock('@/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session')>();
  const store = new actual.InMemoryStore();
  return { ...actual, getStore: () => store };
});
vi.mock('@/lib/services/spotify.service');
vi.mock('@/lib/spotify/token', () => ({ refreshSpotifyToken: vi.fn() }));
vi.mock('@/lib/websocket/server', () => ({ broadcastToSession: vi.fn() }));
vi.mock('@/lib/queue-auto-repopulate', () => ({ checkAndRepopulateQueue: vi.fn() }));
vi.mock('@/lib/playback/monitor', () => ({ ensurePlaybackMonitor: vi.fn(), stopPlaybackMonitor: vi.fn() }));

const HOST = 'host';
const GUEST = 'guest';

function signIn(userId: string | null) {
  const authSession: AuthSession | null = userId
    ? { user: { id: userId, spotifyId: userId }, accessToken: `${userId}-token`, expires: '2099-01-01' }
    : null;
  vi.mocked(getServerSession).mockResolvedValue(authSession);
}

async function saveSession(overrides?: Partial<Session>): Promise<Session> {
  const session = createMockSession({
    hostId: HOST,
    djs: [HOST],
    participants: [
      createMockParticipant({ userId: HOST, isHost: true, isDJ: true }),
      createMockParticipant({ userId: GUEST }),
    ],
    activeDeviceId: 'tv',
    activeDeviceName: 'TV',
    playbackOwner: { userId: HOST, accessToken: 'owner-token', refreshToken: 'rt', expiresAt: Date.now() + 3_600_000 },
    queue: createMockQueue(['b', 'c', 'd']),
    nowPlaying: { trackId: 'a', startedAt: Date.now() - 60_000 },
    playedTracks: ['a'],
    ...overrides,
  });
  await getStore().set(session.id, session);
  return session;
}

function post(path: string, body: unknown) {
  return new NextRequest(`https://dev.local:3000${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function playbackState(trackId: string, isPlaying: boolean): PlaybackState {
  return {
    is_playing: isPlaying,
    progress_ms: 1000,
    item: createMockSpotifyTrack({ id: trackId }),
    device: createMockSpotifyDevice({ id: 'tv' }),
    shuffle_state: false,
    repeat_state: 'off',
  };
}

function tokensUsed(): unknown[] {
  return vi.mocked(SpotifyService).mock.calls.map((call) => call[0]);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(SpotifyService.prototype.getPlaybackState).mockResolvedValue(playbackState('a', true));
});

describe('GET /api/playback/state', () => {
  it('shows a guest what the session device plays, read with the owner\u2019s account', async () => {
    const session = await saveSession();
    signIn(GUEST);

    const response = await StateGET(new NextRequest(`https://dev.local:3000/api/playback/state?sessionId=${session.id}`));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.state.item.id).toBe('a');
    expect(tokensUsed()).toEqual(['owner-token']);
  });

  it('hides what the owner plays on their other devices', async () => {
    const session = await saveSession();
    vi.mocked(SpotifyService.prototype.getPlaybackState).mockResolvedValue({
      ...playbackState('podcast', true),
      device: createMockSpotifyDevice({ id: 'phone', name: 'Phone' }),
    });
    signIn(GUEST);

    const response = await StateGET(new NextRequest(`https://dev.local:3000/api/playback/state?sessionId=${session.id}`));

    expect((await response.json()).state).toBeNull();
  });

  it('returns no state before a device is connected', async () => {
    const session = await saveSession({ playbackOwner: undefined });
    signIn(GUEST);

    const response = await StateGET(new NextRequest(`https://dev.local:3000/api/playback/state?sessionId=${session.id}`));

    expect((await response.json()).state).toBeNull();
    expect(SpotifyService).not.toHaveBeenCalled();
  });

  it('refuses people outside the session', async () => {
    const session = await saveSession();
    signIn('stranger');

    const response = await StateGET(new NextRequest(`https://dev.local:3000/api/playback/state?sessionId=${session.id}`));

    expect(response.status).toBe(403);
  });
});

describe('POST /api/playback/play', () => {
  it('returns 401 when not signed in', async () => {
    signIn(null);
    const response = await PlayPOST(post('/api/playback/play', { sessionId: 'x' }));
    expect(response.status).toBe(401);
  });

  it('refuses guests', async () => {
    const session = await saveSession();
    signIn(GUEST);

    const response = await PlayPOST(post('/api/playback/play', { sessionId: session.id }));

    expect(response.status).toBe(403);
  });

  it('asks for a device before anything can play', async () => {
    const session = await saveSession({ playbackOwner: undefined });
    signIn(HOST);

    const response = await PlayPOST(post('/api/playback/play', { sessionId: session.id }));

    expect(response.status).toBe(409);
  });

  it('resumes the paused track instead of jumping to the next one', async () => {
    const session = await saveSession();
    vi.mocked(SpotifyService.prototype.getPlaybackState).mockResolvedValue(playbackState('a', false));
    signIn(HOST);

    const response = await PlayPOST(post('/api/playback/play', { sessionId: session.id }));

    expect((await response.json()).resumed).toBe(true);
    expect(SpotifyService.prototype.play).toHaveBeenCalledWith('tv');
    expect((await getStore().get(session.id))?.queue).toHaveLength(3);
  });

  it('starts the session queue on the owner\u2019s device', async () => {
    const session = await saveSession({ nowPlaying: undefined });
    signIn(HOST);

    const response = await PlayPOST(post('/api/playback/play', { sessionId: session.id }));

    expect((await response.json()).resumed).toBe(false);
    expect(SpotifyService.prototype.play).toHaveBeenCalledWith('tv', [
      'spotify:track:b',
      'spotify:track:c',
      'spotify:track:d',
    ]);
    expect(tokensUsed().every((token) => token === 'owner-token')).toBe(true);
    expect((await getStore().get(session.id))?.nowPlaying?.trackId).toBe('b');
  });

  it('returns 400 when there is nothing to play', async () => {
    const session = await saveSession({ nowPlaying: undefined, queue: [] });
    signIn(HOST);

    const response = await PlayPOST(post('/api/playback/play', { sessionId: session.id }));

    expect(response.status).toBe(400);
  });

  it('explains an offline device', async () => {
    const session = await saveSession({ nowPlaying: undefined });
    vi.mocked(SpotifyService.prototype.play).mockRejectedValueOnce({ statusCode: 404, body: { error: { message: 'Device not found' } } });
    signIn(HOST);

    const response = await PlayPOST(post('/api/playback/play', { sessionId: session.id }));

    expect(response.status).toBe(404);
    expect((await response.json()).error).toMatch(/offline/);
  });
});

describe('POST /api/playback/pause', () => {
  it('pauses the session device with the owner\u2019s account', async () => {
    const session = await saveSession();
    signIn(HOST);

    const response = await PausePOST(post('/api/playback/pause', { sessionId: session.id }));

    expect(response.status).toBe(200);
    expect(SpotifyService.prototype.pause).toHaveBeenCalledWith('tv');
    expect(tokensUsed()[0]).toBe('owner-token');
  });

  it('holds the session lock while it refreshes an expiring owner token', async () => {
    const session = await saveSession({
      playbackOwner: { userId: HOST, accessToken: 'old', refreshToken: 'rt', expiresAt: Date.now() + 1_000 },
    });
    signIn(HOST);
    let finishRefresh: (tokens: Awaited<ReturnType<typeof refreshSpotifyToken>>) => void = () => {};
    vi.mocked(refreshSpotifyToken).mockReturnValue(new Promise((resolve) => (finishRefresh = resolve)));

    const pause = PausePOST(post('/api/playback/pause', { sessionId: session.id }));
    await vi.waitFor(() => expect(refreshSpotifyToken).toHaveBeenCalled());
    const order: string[] = [];
    const leave = withSessionLock(session.id, async () => {
      order.push('leave');
      const current = await getStore().get(session.id);
      current!.participants = current!.participants.filter((p) => p.userId !== GUEST);
      await getStore().set(session.id, current!);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    order.push('refresh');
    finishRefresh({ accessToken: 'new', refreshToken: 'rt2', expiresAt: Date.now() + 3_600_000 });

    expect((await pause).status).toBe(200);
    await leave;
    expect(order).toEqual(['refresh', 'leave']);
    expect((await getStore().get(session.id))?.participants.map((p) => p.userId)).toEqual([HOST]);
  });
});

describe('POST /api/playback/skip', () => {
  it('plays the next track of the session queue, not Spotify\u2019s own next', async () => {
    const session = await saveSession();
    signIn(HOST);

    const response = await SkipPOST(post('/api/playback/skip', { sessionId: session.id }));

    expect(response.status).toBe(200);
    expect(SpotifyService.prototype.skipToNext).not.toHaveBeenCalled();
    expect(SpotifyService.prototype.play).toHaveBeenCalledWith('tv', [
      'spotify:track:b',
      'spotify:track:c',
      'spotify:track:d',
    ]);
  });

  it('falls back to Spotify\u2019s next when the queue is empty', async () => {
    const session = await saveSession({ queue: [] });
    signIn(HOST);

    await SkipPOST(post('/api/playback/skip', { sessionId: session.id }));

    expect(SpotifyService.prototype.skipToNext).toHaveBeenCalledWith('tv');
    expect((await getStore().get(session.id))?.nowPlaying).toBeUndefined();
  });
});

describe('POST /api/playback/play-from-queue', () => {
  it('jumps to the chosen track and counts the ones before it as played', async () => {
    const session = await saveSession();
    signIn(HOST);

    const response = await PlayFromQueuePOST(post('/api/playback/play-from-queue', { sessionId: session.id, position: 1 }));

    expect(response.status).toBe(200);
    const saved = await getStore().get(session.id);
    expect(saved?.playedTracks).toEqual(['a', 'b', 'c']);
    expect(saved?.queue.map((item) => item.track.id)).toEqual(['d']);
  });

  it('rejects a position past the end of the queue', async () => {
    const session = await saveSession();
    signIn(HOST);

    const response = await PlayFromQueuePOST(post('/api/playback/play-from-queue', { sessionId: session.id, position: 3 }));

    expect(response.status).toBe(400);
  });
});

describe('POST /api/playback/track-change', () => {
  it('advances the queue once however many participants report the change', async () => {
    const session = await saveSession();
    vi.mocked(SpotifyService.prototype.getPlaybackState).mockResolvedValue(playbackState('b', true));

    signIn(GUEST);
    const first = await TrackChangePOST(post('/api/playback/track-change', { sessionId: session.id, trackId: 'b' }));
    signIn(HOST);
    const second = await TrackChangePOST(post('/api/playback/track-change', { sessionId: session.id, trackId: 'b' }));

    expect((await first.json()).outcome).toBe('advanced');
    expect((await second.json()).outcome).toBe('ignored');
    expect((await getStore().get(session.id))?.queue.map((item) => item.track.id)).toEqual(['c', 'd']);
  });

  it('ignores a guest claiming the track changed when the device says otherwise', async () => {
    const session = await saveSession();
    signIn(GUEST);

    const response = await TrackChangePOST(post('/api/playback/track-change', { sessionId: session.id, trackId: 'made-up' }));

    expect((await response.json()).outcome).toBe('ignored');
    expect(SpotifyService.prototype.play).not.toHaveBeenCalled();
    expect((await getStore().get(session.id))?.queue).toHaveLength(3);
  });
});

describe('POST /api/playback/init', () => {
  it('lists the DJ\u2019s devices when none is chosen', async () => {
    const session = await saveSession({ playbackOwner: undefined });
    vi.mocked(SpotifyService.prototype.getDevices).mockResolvedValue([createMockSpotifyDevice({ id: 'tv' })]);
    signIn(HOST);

    const response = await InitPOST(post('/api/playback/init', { sessionId: session.id }));

    expect((await response.json()).availableDevices.map((d: { id: string }) => d.id)).toEqual(['tv']);
    expect((await getStore().get(session.id))?.playbackOwner).toBeUndefined();
  });

  it('makes the DJ who picks the device its playback account', async () => {
    const session = await saveSession({ playbackOwner: undefined, activeDeviceId: undefined });
    vi.mocked(SpotifyService.prototype.getDevices).mockResolvedValue([createMockSpotifyDevice({ id: 'stereo', name: 'Stereo' })]);
    vi.mocked(getToken).mockResolvedValue({ accessToken: 'host-token', refreshToken: 'host-refresh', accessTokenExpires: 123 });
    signIn(HOST);

    const response = await InitPOST(post('/api/playback/init', { sessionId: session.id, deviceId: 'stereo' }));

    expect(response.status).toBe(200);
    const saved = await getStore().get(session.id);
    expect(saved?.activeDeviceId).toBe('stereo');
    expect(saved?.playbackOwner).toEqual({
      userId: HOST,
      accessToken: 'host-token',
      refreshToken: 'host-refresh',
      expiresAt: 123,
    });
  });

  it('asks the DJ to sign in again when no refresh token is available', async () => {
    const session = await saveSession({ playbackOwner: undefined });
    vi.mocked(SpotifyService.prototype.getDevices).mockResolvedValue([createMockSpotifyDevice({ id: 'tv' })]);
    vi.mocked(getToken).mockResolvedValue(null);
    signIn(HOST);

    const response = await InitPOST(post('/api/playback/init', { sessionId: session.id, deviceId: 'tv' }));

    expect(response.status).toBe(401);
  });
});
