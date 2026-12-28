import type { SpotifyAlbum, SpotifyArtist, Track } from "@/types";

/** Strip a Spotify track to the fields the app reads, so sessions and clients carry no extra Spotify data */
export function toTrack(track: Track): Track {
  return {
    id: track.id,
    name: track.name,
    uri: track.uri,
    duration_ms: track.duration_ms,
    artists: track.artists.map(toArtistRef),
    album: toAlbum(track.album),
    external_urls: { spotify: track.external_urls.spotify },
    preview_url: track.preview_url ?? null,
  };
}

function toArtistRef(artist: SpotifyArtist): SpotifyArtist {
  return {
    id: artist.id,
    name: artist.name,
    uri: artist.uri,
    external_urls: { spotify: artist.external_urls.spotify },
  };
}

function toAlbum(album: SpotifyAlbum): SpotifyAlbum {
  return {
    id: album.id,
    name: album.name,
    images: album.images.map((image) => ({
      url: image.url,
      height: image.height,
      width: image.width,
    })),
    uri: album.uri,
    external_urls: { spotify: album.external_urls.spotify },
  };
}
