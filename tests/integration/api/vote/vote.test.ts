import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST as LikePOST } from '@/app/api/vote/like/route';
import { getServerSession } from 'next-auth';
import { SessionService } from '@/lib/services/session.service';
import { SpotifyService } from '@/lib/services/spotify.service';
import { createMockSession } from '../../../factories/session.factory';
import { createMockSpotifyTrack } from '../../../factories/spotify.factory';
import { NextRequest } from 'next/server';

// Mock dependencies
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(),
}));

vi.mock('@/lib/session', () => ({
  getStore: vi.fn(() => ({
    get: vi.fn(),
    set: vi.fn(),
    delete: vi.fn(),
  })),
}));

vi.mock('@/lib/services/session.service');
vi.mock('@/lib/services/spotify.service');

vi.mock('@/lib/websocket/server', () => ({
  broadcastToSession: vi.fn(),
}));

vi.mock('@/lib/queue-background-regen', () => ({
  triggerBackgroundRegeneration: vi.fn(),
}));

describe('POST /api/vote/like', () => {
  const mockAccessToken = 'mock-access-token';
  const mockUserId = 'user-123';
  const mockUserName = 'Test User';
  const mockSessionId = 'session-123';
  const mockTrackId = 'track-123';

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(SpotifyService.prototype.getTrack).mockResolvedValue(
      createMockSpotifyTrack({ id: mockTrackId })
    );
  });

  const createRequest = (body: unknown) => {
    return new NextRequest('http://localhost:3000/api/vote/like', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  };

  it('returns 401 when not authenticated', async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);

    const request = createRequest({ sessionId: mockSessionId, trackId: mockTrackId });
    const response = await LikePOST(request);
    const data = await response.json();

    expect(response.status).toBe(401);
    expect(data.error).toBe('Unauthorized');
  });

  it('returns 401 when session has no access token', async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: undefined,
    } as never);

    const request = createRequest({ sessionId: mockSessionId, trackId: mockTrackId });
    const response = await LikePOST(request);
    const data = await response.json();

    expect(response.status).toBe(401);
    expect(data.error).toBe('Unauthorized');
  });

  it('returns 400 when sessionId is missing', async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: mockAccessToken,
    } as never);

    const request = createRequest({ trackId: mockTrackId });
    const response = await LikePOST(request);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error).toBe('Invalid request body');
  });

  it('returns 400 when trackId is missing', async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: mockAccessToken,
    } as never);

    const request = createRequest({ sessionId: mockSessionId });
    const response = await LikePOST(request);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error).toBe('Invalid request body');
  });

  it('returns 400 when sessionId is empty string', async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: mockAccessToken,
    } as never);

    const request = createRequest({ sessionId: '', trackId: mockTrackId });
    const response = await LikePOST(request);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error).toBe('Invalid request body');
  });

  it('returns 400 when trackId is empty string', async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: mockAccessToken,
    } as never);

    const request = createRequest({ sessionId: mockSessionId, trackId: '' });
    const response = await LikePOST(request);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error).toBe('Invalid request body');
  });

  it('returns 404 when session not found', async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: mockAccessToken,
    } as never);

    vi.mocked(SessionService.prototype.getSession).mockResolvedValue(null);

    const request = createRequest({ sessionId: mockSessionId, trackId: mockTrackId });
    const response = await LikePOST(request);
    const data = await response.json();

    expect(response.status).toBe(404);
    expect(data.error).toBe('Session not found');
  });

  it('returns 403 when user is not a participant', async () => {
    const mockSession = createMockSession({
      id: mockSessionId,
      participants: [
        { userId: 'other-user', name: 'Other User', isHost: true, isDJ: true, joinedAt: Date.now(), sharesTaste: false },
      ],
    });

    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: mockAccessToken,
    } as never);

    vi.mocked(SessionService.prototype.getSession).mockResolvedValue(mockSession);
    vi.mocked(SessionService.prototype.isParticipant).mockReturnValue(false);

    const request = createRequest({ sessionId: mockSessionId, trackId: mockTrackId });
    const response = await LikePOST(request);
    const data = await response.json();

    expect(response.status).toBe(403);
    expect(data.error).toBe('Not a participant of this session');
  });

  it('adds like vote successfully', async () => {
    const mockSession = createMockSession({
      id: mockSessionId,
      participants: [
        { userId: mockUserId, name: mockUserName, isHost: false, isDJ: false, joinedAt: Date.now(), sharesTaste: false },
      ],
      votes: {
        like: [],
        skip: [],
      },
    });

    const { getStore } = await import('@/lib/session');
    const mockStore = {
      set: vi.fn(),
    };
    vi.mocked(getStore).mockReturnValue(mockStore as never);

    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: mockAccessToken,
    } as never);

    vi.mocked(SessionService.prototype.getSession).mockResolvedValue(mockSession);
    vi.mocked(SessionService.prototype.isParticipant).mockReturnValue(true);

    const request = createRequest({ sessionId: mockSessionId, trackId: mockTrackId });
    const response = await LikePOST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.liked).toBe(true);
    expect(data.likeCount).toBe(1);
  });

  it('keeps the liked track so the blend can boost its artists', async () => {
    const mockSession = createMockSession({ id: mockSessionId });
    const { getStore } = await import('@/lib/session');
    vi.mocked(getStore).mockReturnValue({ set: vi.fn() } as never);
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: mockAccessToken,
    } as never);
    vi.mocked(SessionService.prototype.getSession).mockResolvedValue(mockSession);
    vi.mocked(SessionService.prototype.isParticipant).mockReturnValue(true);

    await LikePOST(createRequest({ sessionId: mockSessionId, trackId: mockTrackId }));

    expect(SpotifyService.prototype.getTrack).toHaveBeenCalledWith(mockTrackId);
    expect(mockSession.likedTracks.map((t) => t.id)).toEqual([mockTrackId]);
  });

  it('returns 404 when the liked track does not exist', async () => {
    const { getStore } = await import('@/lib/session');
    vi.mocked(getStore).mockReturnValue({ set: vi.fn() } as never);
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: mockAccessToken,
    } as never);
    vi.mocked(SessionService.prototype.getSession).mockResolvedValue(
      createMockSession({ id: mockSessionId })
    );
    vi.mocked(SessionService.prototype.isParticipant).mockReturnValue(true);
    vi.mocked(SpotifyService.prototype.getTrack).mockResolvedValue(null);

    const response = await LikePOST(createRequest({ sessionId: mockSessionId, trackId: 'missing' }));

    expect(response.status).toBe(404);
  });

  it('removes like vote when already liked (unlike)', async () => {
    const mockSession = createMockSession({
      id: mockSessionId,
      participants: [
        { userId: mockUserId, name: mockUserName, isHost: false, isDJ: false, joinedAt: Date.now(), sharesTaste: false },
      ],
      votes: {
        like: [
          { userId: mockUserId, trackId: mockTrackId, timestamp: Date.now() },
        ],
        skip: [],
      },
    });

    const { getStore } = await import('@/lib/session');
    const mockStore = {
      set: vi.fn(),
    };
    vi.mocked(getStore).mockReturnValue(mockStore as never);

    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: mockAccessToken,
    } as never);

    vi.mocked(SessionService.prototype.getSession).mockResolvedValue(mockSession);
    vi.mocked(SessionService.prototype.isParticipant).mockReturnValue(true);

    const request = createRequest({ sessionId: mockSessionId, trackId: mockTrackId });
    const response = await LikePOST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.liked).toBe(false);
    expect(data.likeCount).toBe(0);
  });

  it('counts likes correctly with multiple users', async () => {
    const mockSession = createMockSession({
      id: mockSessionId,
      participants: [
        { userId: mockUserId, name: mockUserName, isHost: false, isDJ: false, joinedAt: Date.now(), sharesTaste: false },
        { userId: 'user-2', name: 'User 2', isHost: false, isDJ: false, joinedAt: Date.now(), sharesTaste: false },
        { userId: 'user-3', name: 'User 3', isHost: false, isDJ: false, joinedAt: Date.now(), sharesTaste: false },
      ],
      votes: {
        like: [
          { userId: 'user-2', trackId: mockTrackId, timestamp: Date.now() },
          { userId: 'user-3', trackId: mockTrackId, timestamp: Date.now() },
        ],
        skip: [],
      },
    });

    const { getStore } = await import('@/lib/session');
    const mockStore = {
      set: vi.fn(),
    };
    vi.mocked(getStore).mockReturnValue(mockStore as never);

    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: mockAccessToken,
    } as never);

    vi.mocked(SessionService.prototype.getSession).mockResolvedValue(mockSession);
    vi.mocked(SessionService.prototype.isParticipant).mockReturnValue(true);

    const request = createRequest({ sessionId: mockSessionId, trackId: mockTrackId });
    const response = await LikePOST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.liked).toBe(true);
    expect(data.likeCount).toBe(3);
  });

  it('only affects likes for the specific track', async () => {
    const mockSession = createMockSession({
      id: mockSessionId,
      participants: [
        { userId: mockUserId, name: mockUserName, isHost: false, isDJ: false, joinedAt: Date.now(), sharesTaste: false },
      ],
      votes: {
        like: [
          { userId: mockUserId, trackId: 'different-track', timestamp: Date.now() },
          { userId: 'user-2', trackId: mockTrackId, timestamp: Date.now() },
        ],
        skip: [],
      },
    });

    const { getStore } = await import('@/lib/session');
    const mockStore = {
      set: vi.fn(),
    };
    vi.mocked(getStore).mockReturnValue(mockStore as never);

    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: mockAccessToken,
    } as never);

    vi.mocked(SessionService.prototype.getSession).mockResolvedValue(mockSession);
    vi.mocked(SessionService.prototype.isParticipant).mockReturnValue(true);

    const request = createRequest({ sessionId: mockSessionId, trackId: mockTrackId });
    const response = await LikePOST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.liked).toBe(true);
    expect(data.likeCount).toBe(2);
  });

  it('handles unexpected errors', async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: mockUserId, name: mockUserName },
      accessToken: mockAccessToken,
    } as never);

    vi.mocked(SessionService.prototype.getSession).mockRejectedValue('Unexpected error');

    const request = createRequest({ sessionId: mockSessionId, trackId: mockTrackId });
    const response = await LikePOST(request);
    const data = await response.json();

    expect(response.status).toBe(500);
    expect(data.error).toBe('Internal server error');
  });
});
