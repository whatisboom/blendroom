import { describe, it, expect } from 'vitest';
import { toClientSession } from '@/lib/session/client-session';
import { buildSessionProfile } from '@/lib/services/taste-analysis.service';
import { createMockSession } from '../../factories/session.factory';
import { createMockSpotifyTrack } from '../../factories/spotify.factory';

describe('toClientSession', () => {
  it('keeps participants\u2019 taste profiles on the server', () => {
    const session = createMockSession({
      profile: buildSessionProfile([
        { userId: 'u1', topTracks: [], topArtists: [], topGenres: ['rock'], lastUpdated: 0 },
      ]),
    });

    const clientSession = toClientSession(session);

    expect(clientSession).not.toHaveProperty('profile');
    expect(clientSession.id).toBe(session.id);
    expect(session.profile).toBeDefined();
  });
});

describe('toClientSession playback credentials', () => {
  it('never sends the device owner\u2019s Spotify tokens to participants', () => {
    const session = createMockSession({
      playbackOwner: { userId: 'u1', accessToken: 'at', refreshToken: 'rt', expiresAt: 1 },
    });

    expect(toClientSession(session)).not.toHaveProperty('playbackOwner');
    expect(session.playbackOwner).toBeDefined();
  });
});

describe('toClientSession queue', () => {
  it('drops which participants each track came from', () => {
    const session = createMockSession({
      queue: [
        {
          track: createMockSpotifyTrack({ id: 't1' }),
          position: 0,
          addedBy: 'algorithm',
          addedAt: 0,
          isStable: true,
          sourceUserIds: ['u1'],
        },
      ],
    });

    const clientSession = toClientSession(session);

    expect(clientSession.queue[0]).not.toHaveProperty('sourceUserIds');
    expect(session.queue[0].sourceUserIds).toEqual(['u1']);
  });
});

describe('toClientSession suggestions', () => {
  it('keeps who suggested which track on the server', () => {
    const session = createMockSession({
      suggestedTracks: [{ track: createMockSpotifyTrack({ id: 't1' }), userId: 'u1', suggestedAt: 0 }],
    });

    expect(toClientSession(session)).not.toHaveProperty('suggestedTracks');
    expect(session.suggestedTracks).toHaveLength(1);
  });
});
