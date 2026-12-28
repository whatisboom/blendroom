/**
 * User and participant types
 */

import { SpotifyArtist, Track } from './spotify';

export interface User {
  id: string;
  spotifyId: string;
  name: string;
  image?: string;
  accessToken: string;
  refreshToken: string;
  tokenExpiresAt: number;
}

export interface TasteProfile {
  userId: string;
  topTracks: Track[];
  topArtists: SpotifyArtist[];
  topGenres: string[];
  lastUpdated: number;           // Timestamp
}

export interface Participant {
  userId: string;
  name: string;
  image?: string;
  joinedAt: number;              // Timestamp
  isHost: boolean;
  isDJ: boolean;
  sharesTaste: boolean;          // Consented to their top items shaping the queue
}
