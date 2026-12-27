import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GET } from '@/app/api/search/tracks/route';
import { getServerSession } from 'next-auth';
import { SpotifyService } from '@/lib/services/spotify.service';
import { NextRequest } from 'next/server';

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(),
}));

vi.mock('@/lib/services/spotify.service');

describe('GET /api/search/tracks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: 'user-1', name: 'User' },
      accessToken: 'token',
    } as never);
    vi.mocked(SpotifyService.prototype.searchTracks).mockResolvedValue([]);
  });

  const search = (query: string) =>
    GET(new NextRequest(`http://localhost:3000/api/search/tracks?${query}`));

  it('defaults to the Spotify maximum of 10 results', async () => {
    const response = await search('q=test');

    expect(response.status).toBe(200);
    expect(SpotifyService.prototype.searchTracks).toHaveBeenCalledWith('test', 10);
  });

  it('rejects a limit above 10', async () => {
    const response = await search('q=test&limit=11');

    expect(response.status).toBe(400);
    expect(SpotifyService.prototype.searchTracks).not.toHaveBeenCalled();
  });
});
