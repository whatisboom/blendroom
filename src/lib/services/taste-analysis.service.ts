import { SpotifyService } from "./spotify.service";
import { toTrack } from "../utils/track";
import type { TasteProfile, SpotifyArtist, SessionProfile, Track } from "@/types";

const TOP_ITEMS_LIMIT = 50;
const TOP_GENRES_LIMIT = 10;

/** Profiles live only on the session object, never in a cross-session cache */
export class TasteAnalysisService {
  private spotifyService: SpotifyService;

  /** /me/top returns the token holder's data, so pass the analyzed user's own token */
  constructor(accessToken: string) {
    this.spotifyService = new SpotifyService(accessToken);
  }

  async analyzeUserTaste(userId: string): Promise<TasteProfile> {
    const [shortTermTracks, mediumTermTracks, topArtists] = await Promise.all([
      this.spotifyService.getUserTopTracks(TOP_ITEMS_LIMIT, "short_term"),
      this.spotifyService.getUserTopTracks(TOP_ITEMS_LIMIT, "medium_term"),
      this.spotifyService.getUserTopArtists(TOP_ITEMS_LIMIT, "medium_term"),
    ]);

    const topTracks = dedupeTracks([...shortTermTracks, ...mediumTermTracks]).map(toTrack);
    console.log(`[TasteAnalysis] Fetched ${topTracks.length} tracks and ${topArtists.length} artists for user ${userId}`);

    return {
      userId,
      topTracks,
      topArtists: topArtists.map(toProfileArtist),
      topGenres: extractTopGenres(topArtists),
      lastUpdated: Date.now(),
    };
  }
}

export function buildSessionProfile(tasteProfiles: TasteProfile[]): SessionProfile {
  return {
    commonArtists: findCommonArtists(tasteProfiles).map((a) => a.id),
    commonGenres: findCommonGenres(tasteProfiles),
    tasteProfiles,
  };
}

export function findCommonArtists(profiles: TasteProfile[]): SpotifyArtist[] {
  if (profiles.length === 0) return [];
  if (profiles.length === 1) return profiles[0].topArtists;

  return profiles[0].topArtists.filter((artist) =>
    profiles.every((profile) => profile.topArtists.some((a) => a.id === artist.id))
  );
}

/** Genres in at least half of the profiles, most common first */
export function findCommonGenres(profiles: TasteProfile[]): string[] {
  if (profiles.length === 0) return [];
  if (profiles.length === 1) return profiles[0].topGenres;

  const genreCounts = new Map<string, number>();
  for (const profile of profiles) {
    for (const genre of new Set(profile.topGenres)) {
      genreCounts.set(genre, (genreCounts.get(genre) || 0) + 1);
    }
  }

  const threshold = Math.ceil(profiles.length / 2);
  return Array.from(genreCounts.entries())
    .filter(([, count]) => count >= threshold)
    .sort((a, b) => b[1] - a[1])
    .map(([genre]) => genre);
}

function dedupeTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  return tracks.filter((track) => {
    if (seen.has(track.id)) return false;
    seen.add(track.id);
    return true;
  });
}

function toProfileArtist(artist: SpotifyArtist): SpotifyArtist {
  return {
    id: artist.id,
    name: artist.name,
    uri: artist.uri,
    external_urls: { spotify: artist.external_urls.spotify },
    ...(artist.genres && artist.genres.length > 0 ? { genres: artist.genres } : {}),
  };
}

function extractTopGenres(artists: SpotifyArtist[]): string[] {
  const genreCounts = new Map<string, number>();
  for (const artist of artists) {
    for (const genre of artist.genres ?? []) {
      genreCounts.set(genre, (genreCounts.get(genre) || 0) + 1);
    }
  }

  return Array.from(genreCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_GENRES_LIMIT)
    .map(([genre]) => genre);
}
