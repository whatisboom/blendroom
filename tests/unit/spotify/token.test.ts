import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { refreshSpotifyToken, SpotifyTokenRevokedError } from '@/lib/spotify/token';

function answer(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));
}

describe('refreshSpotifyToken', () => {
  beforeEach(() => {
    vi.stubEnv('SPOTIFY_CLIENT_ID', 'client');
    vi.stubEnv('SPOTIFY_CLIENT_SECRET', 'secret');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('reports a revoked grant when Spotify answers invalid_grant', async () => {
    answer(400, { error: 'invalid_grant', error_description: 'Refresh token revoked' });

    await expect(refreshSpotifyToken('rt')).rejects.toBeInstanceOf(SpotifyTokenRevokedError);
  });

  it('reports any other failure as a plain error, since a retry may still succeed', async () => {
    answer(503, { error: 'server_error' });

    const failure = await refreshSpotifyToken('rt').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(SpotifyTokenRevokedError);
  });
});
