import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  TasteAnalysisService,
  buildSessionProfile,
  findCommonArtists,
  findCommonGenres,
} from '@/lib/services/taste-analysis.service';
import { SpotifyService } from '@/lib/services/spotify.service';
import { createMockSpotifyArtist, createMockSpotifyTrack } from '../../factories/spotify.factory';
import type { SpotifyArtist, TasteProfile } from '@/types';

vi.mock('@/lib/services/spotify.service');

const artist = (id: string, genres?: string[]): SpotifyArtist =>
  createMockSpotifyArtist({ id, ...(genres ? { genres } : {}) });

const profile = (userId: string, overrides: Partial<TasteProfile> = {}): TasteProfile => ({
  userId,
  topTracks: [],
  topArtists: [],
  topGenres: [],
  lastUpdated: 0,
  ...overrides,
});

describe('TasteAnalysisService.analyzeUserTaste', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('reads short and medium term top tracks plus top artists, 50 each', async () => {
    vi.mocked(SpotifyService.prototype.getUserTopTracks).mockResolvedValue([]);
    vi.mocked(SpotifyService.prototype.getUserTopArtists).mockResolvedValue([]);

    await new TasteAnalysisService('token').analyzeUserTaste('user-1');

    expect(SpotifyService.prototype.getUserTopTracks).toHaveBeenCalledWith(50, 'short_term');
    expect(SpotifyService.prototype.getUserTopTracks).toHaveBeenCalledWith(50, 'medium_term');
    expect(SpotifyService.prototype.getUserTopArtists).toHaveBeenCalledWith(50, 'medium_term');
  });

  it('merges both time ranges without duplicates', async () => {
    const shared = createMockSpotifyTrack({ id: 'shared' });
    vi.mocked(SpotifyService.prototype.getUserTopTracks)
      .mockResolvedValueOnce([createMockSpotifyTrack({ id: 'recent' }), shared])
      .mockResolvedValueOnce([shared, createMockSpotifyTrack({ id: 'older' })]);
    vi.mocked(SpotifyService.prototype.getUserTopArtists).mockResolvedValue([]);

    const result = await new TasteAnalysisService('token').analyzeUserTaste('user-1');

    expect(result.topTracks.map((t) => t.id)).toEqual(['recent', 'shared', 'older']);
  });

  it('ranks genres by how many top artists carry them', async () => {
    vi.mocked(SpotifyService.prototype.getUserTopTracks).mockResolvedValue([]);
    vi.mocked(SpotifyService.prototype.getUserTopArtists).mockResolvedValue([
      artist('a1', ['rock', 'indie']),
      artist('a2', ['rock']),
      artist('a3'),
    ]);

    const result = await new TasteAnalysisService('token').analyzeUserTaste('user-1');

    expect(result.topGenres).toEqual(['rock', 'indie']);
    expect(result.topArtists[2]).not.toHaveProperty('genres');
  });

  it('works when Spotify returns no genres at all', async () => {
    vi.mocked(SpotifyService.prototype.getUserTopTracks).mockResolvedValue([]);
    vi.mocked(SpotifyService.prototype.getUserTopArtists).mockResolvedValue([artist('a1'), artist('a2')]);

    const result = await new TasteAnalysisService('token').analyzeUserTaste('user-1');

    expect(result.topGenres).toEqual([]);
  });
});

describe('findCommonArtists', () => {
  it('returns every artist for a single profile', () => {
    expect(findCommonArtists([profile('u1', { topArtists: [artist('a1')] })]).map((a) => a.id)).toEqual(['a1']);
  });

  it('keeps only artists present in every profile', () => {
    const common = findCommonArtists([
      profile('u1', { topArtists: [artist('a1'), artist('a2')] }),
      profile('u2', { topArtists: [artist('a2'), artist('a3')] }),
    ]);

    expect(common.map((a) => a.id)).toEqual(['a2']);
  });

  it('returns nothing for no profiles', () => {
    expect(findCommonArtists([])).toEqual([]);
  });
});

describe('findCommonGenres', () => {
  it('keeps genres shared by at least half the profiles, most common first', () => {
    const common = findCommonGenres([
      profile('u1', { topGenres: ['rock', 'jazz'] }),
      profile('u2', { topGenres: ['rock', 'pop'] }),
      profile('u3', { topGenres: ['rock', 'pop'] }),
      profile('u4', { topGenres: ['metal'] }),
    ]);

    expect(common).toEqual(['rock', 'pop']);
  });

  it('returns nothing for no profiles', () => {
    expect(findCommonGenres([])).toEqual([]);
  });
});

describe('buildSessionProfile', () => {
  it('derives common artists and genres from the given profiles', () => {
    const profiles = [
      profile('u1', { topArtists: [artist('a1')], topGenres: ['rock'] }),
      profile('u2', { topArtists: [artist('a1')], topGenres: ['rock'] }),
    ];

    expect(buildSessionProfile(profiles)).toEqual({
      commonArtists: ['a1'],
      commonGenres: ['rock'],
      tasteProfiles: profiles,
    });
  });
});
