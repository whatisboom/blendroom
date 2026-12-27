declare module "spotify-web-api-node" {
  export default class SpotifyWebApi {
    constructor(credentials?: {
      clientId?: string;
      clientSecret?: string;
      redirectUri?: string;
    });

    setAccessToken(accessToken: string): void;
    setRefreshToken(refreshToken: string): void;
    resetAccessToken(): void;
    resetRefreshToken(): void;
    getAccessToken(): string | undefined;
    getRefreshToken(): string | undefined;

    // User methods
    getMe(): Promise<{ body: SpotifyApi.CurrentUsersProfileResponse }>;

    // Top items
    getMyTopTracks(options?: {
      limit?: number;
      offset?: number;
      time_range?: "short_term" | "medium_term" | "long_term";
    }): Promise<{ body: SpotifyApi.UsersTopTracksResponse }>;

    getMyTopArtists(options?: {
      limit?: number;
      offset?: number;
      time_range?: "short_term" | "medium_term" | "long_term";
    }): Promise<{ body: SpotifyApi.UsersTopArtistsResponse }>;

    // Playback
    getMyCurrentPlaybackState(options?: {
      market?: string;
    }): Promise<{ body: SpotifyApi.CurrentPlaybackResponse }>;

    getMyDevices(): Promise<{ body: SpotifyApi.UserDevicesResponse }>;

    transferMyPlayback(
      deviceIds: string[],
      options?: { play?: boolean }
    ): Promise<{ body: Record<string, never> }>;

    play(options?: {
      device_id?: string;
      context_uri?: string;
      uris?: string[];
      offset?: { position?: number; uri?: string };
      position_ms?: number;
    }): Promise<{ body: Record<string, never> }>;

    pause(options?: { device_id?: string }): Promise<{ body: Record<string, never> }>;

    skipToNext(options?: { device_id?: string }): Promise<{ body: Record<string, never> }>;

    skipToPrevious(options?: { device_id?: string }): Promise<{ body: Record<string, never> }>;

    seek(
      positionMs: number,
      options?: { device_id?: string }
    ): Promise<{ body: Record<string, never> }>;

    // Search
    searchTracks(
      query: string,
      options?: { limit?: number; offset?: number; market?: string }
    ): Promise<{ body: SpotifyApi.TrackSearchResponse }>;

    getTrack(
      trackId: string,
      options?: { market?: string }
    ): Promise<{ body: SpotifyApi.SingleTrackResponse }>;

    // Artist methods
    getArtistTopTracks(
      artistId: string,
      country: string
    ): Promise<{ body: { tracks: SpotifyApi.TrackObjectFull[] } }>;

    // Queue methods
    addToQueue(
      trackUri: string,
      options?: { device_id?: string }
    ): Promise<{ body: Record<string, never> }>;
  }
}
