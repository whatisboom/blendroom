import { describe, it, expect } from 'vitest';
import { toClientSession } from '@/lib/session/client-session';
import { buildSessionProfile } from '@/lib/services/taste-analysis.service';
import { createMockSession } from '../../factories/session.factory';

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
