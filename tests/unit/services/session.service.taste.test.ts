import { describe, it, expect, vi } from 'vitest';
import { setupSessionServiceTest, serviceMocks } from './session.service.setup';
import { createMockSpotifyTrack } from '../../factories/spotify.factory';
import type { TasteProfile } from '@/types';

const profileFor = (userId: string): TasteProfile => ({
  userId,
  topTracks: [createMockSpotifyTrack({ id: `${userId}-track` })],
  topArtists: [],
  topGenres: [],
  lastUpdated: Date.now(),
});

describe('SessionService - taste data and consent', () => {
  const { getStore, getService } = setupSessionServiceTest();

  it('does not read Spotify top items without consent', async () => {
    const service = getService();
    const session = await service.createSession('host', 'Host');

    const joined = await service.joinSession(session.code, 'guest', 'Guest');

    expect(serviceMocks.analyzeUserTaste).not.toHaveBeenCalled();
    expect(joined.participants.find((p) => p.userId === 'guest')?.sharesTaste).toBe(false);
    expect(joined.profile?.tasteProfiles ?? []).toHaveLength(0);
  });

  it('stores the taste profile on the session when the guest consents', async () => {
    serviceMocks.analyzeUserTaste.mockResolvedValue(profileFor('guest'));
    const service = getService();
    const session = await service.createSession('host', 'Host');

    const joined = await service.joinSession(session.code, 'guest', 'Guest', { shareTaste: true });

    expect(serviceMocks.analyzeUserTaste).toHaveBeenCalledWith('guest');
    expect(joined.participants.find((p) => p.userId === 'guest')?.sharesTaste).toBe(true);
    expect(joined.profile?.tasteProfiles.map((p) => p.userId)).toEqual(['guest']);
  });

  it('still joins without taste data when Spotify fails', async () => {
    serviceMocks.analyzeUserTaste.mockRejectedValue(new Error('Spotify down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const service = getService();
    const session = await service.createSession('host', 'Host');

    const joined = await service.joinSession(session.code, 'guest', 'Guest', { shareTaste: true });

    expect(joined.participants.find((p) => p.userId === 'guest')?.sharesTaste).toBe(false);
    expect(joined.profile?.tasteProfiles ?? []).toHaveLength(0);
  });

  it('removes the profile when the guest rejoins without consent', async () => {
    serviceMocks.analyzeUserTaste.mockResolvedValue(profileFor('guest'));
    const service = getService();
    const session = await service.createSession('host', 'Host');
    await service.joinSession(session.code, 'guest', 'Guest', { shareTaste: true });

    const rejoined = await service.joinSession(session.code, 'guest', 'Guest', { shareTaste: false });

    expect(rejoined.participants).toHaveLength(2);
    expect(rejoined.participants.find((p) => p.userId === 'guest')?.sharesTaste).toBe(false);
    expect(rejoined.profile?.tasteProfiles ?? []).toHaveLength(0);
  });

  it('deletes the leaving guest\u2019s taste data, suggestions and likes', async () => {
    serviceMocks.analyzeUserTaste.mockImplementation(async (userId: string) => profileFor(userId));
    const service = getService();
    const store = getStore();
    const session = await service.createSession('host', 'Host');
    await service.joinSession(session.code, 'guest', 'Guest', { shareTaste: true });
    await service.joinSession(session.code, 'friend', 'Friend', { shareTaste: true });

    const stored = await store.get(session.id);
    const liked = createMockSpotifyTrack({ id: 'liked' });
    const sharedLike = createMockSpotifyTrack({ id: 'shared-like' });
    stored!.suggestedTracks = [
      { track: createMockSpotifyTrack({ id: 's1' }), userId: 'guest', suggestedAt: 1 },
      { track: createMockSpotifyTrack({ id: 's2' }), userId: 'friend', suggestedAt: 2 },
    ];
    stored!.likedTracks = [liked, sharedLike];
    stored!.votes.like = [
      { userId: 'guest', trackId: 'liked', timestamp: 1 },
      { userId: 'guest', trackId: 'shared-like', timestamp: 1 },
      { userId: 'friend', trackId: 'shared-like', timestamp: 1 },
    ];
    await store.set(session.id, stored!);

    await service.leaveSession(session.id, 'guest');
    const after = await store.get(session.id);

    expect(after?.profile?.tasteProfiles.map((p) => p.userId)).toEqual(['friend']);
    expect(after?.suggestedTracks.map((s) => s.userId)).toEqual(['friend']);
    expect(after?.likedTracks.map((t) => t.id)).toEqual(['shared-like']);
  });

  it('deletes the playback credentials and device when their owner leaves', async () => {
    serviceMocks.analyzeUserTaste.mockImplementation(async (userId: string) => profileFor(userId));
    const service = getService();
    const store = getStore();
    const session = await service.createSession('host', 'Host');
    await service.joinSession(session.code, 'guest', 'Guest');

    const stored = await store.get(session.id);
    stored!.playbackOwner = { userId: 'host', accessToken: 'at', refreshToken: 'rt', expiresAt: 1 };
    stored!.activeDeviceId = 'tv';
    stored!.nowPlaying = { trackId: 't1', startedAt: 1 };
    await store.set(session.id, stored!);

    await service.leaveSession(session.id, 'host');
    const after = await store.get(session.id);

    expect(after?.playbackOwner).toBeUndefined();
    expect(after?.activeDeviceId).toBeUndefined();
    expect(after?.nowPlaying).toBeUndefined();
  });

  it('stops using a DJ\u2019s Spotify account when the host removes their DJ rights', async () => {
    const service = getService();
    const store = getStore();
    const session = await service.createSession('host', 'Host');
    await service.joinSession(session.code, 'guest', 'Guest');
    await service.manageDJ(session.id, 'host', 'guest', 'add');

    const stored = await store.get(session.id);
    stored!.playbackOwner = { userId: 'guest', accessToken: 'at', refreshToken: 'rt', expiresAt: 1 };
    stored!.activeDeviceId = 'tv';
    await store.set(session.id, stored!);

    await service.manageDJ(session.id, 'host', 'guest', 'remove');
    const after = await store.get(session.id);

    expect(after?.playbackOwner).toBeUndefined();
    expect(after?.activeDeviceId).toBeUndefined();
  });

  it('removes a leaving guest from the sources of queued tracks', async () => {
    const service = getService();
    const store = getStore();
    const session = await service.createSession('host', 'Host');
    await service.joinSession(session.code, 'guest', 'Guest');

    const stored = await store.get(session.id);
    stored!.queue = [
      { track: createMockSpotifyTrack({ id: 'q1' }), position: 0, addedBy: 'algorithm', addedAt: 0, isStable: true, sourceUserIds: ['guest', 'host'] },
    ];
    await store.set(session.id, stored!);

    await service.leaveSession(session.id, 'guest');

    expect((await store.get(session.id))?.queue[0].sourceUserIds).toEqual(['host']);
  });

  it('reads the host\u2019s taste in the background when the host consents', async () => {
    serviceMocks.analyzeUserTaste.mockResolvedValue(profileFor('host'));
    const service = getService();
    const store = getStore();

    const session = await service.createSession('host', 'Host', { shareTaste: true });
    await vi.waitFor(async () => {
      const stored = await store.get(session.id);
      expect(stored?.profile?.tasteProfiles.map((p) => p.userId)).toEqual(['host']);
    });

    expect(serviceMocks.regenerateQueue).toHaveBeenCalled();
  });
});
