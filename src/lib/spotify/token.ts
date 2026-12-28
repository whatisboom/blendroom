import { z } from "zod";
import { SPOTIFY_CALL_TIMEOUT_MS } from "@/lib/constants";

const SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";

const refreshResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
});

export interface SpotifyTokenSet {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export async function refreshSpotifyToken(
  refreshToken: string,
  now: number = Date.now()
): Promise<SpotifyTokenSet> {
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Missing required Spotify credentials in environment variables");
  }

  const response = await fetch(SPOTIFY_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
    signal: AbortSignal.timeout(SPOTIFY_CALL_TIMEOUT_MS),
  });

  const body: unknown = await response.json();
  if (!response.ok) {
    throw new Error(`Spotify token refresh failed with status ${response.status}`);
  }

  const parsed = refreshResponseSchema.parse(body);
  return {
    accessToken: parsed.access_token,
    refreshToken: parsed.refresh_token ?? refreshToken,
    expiresAt: now + parsed.expires_in * 1000,
  };
}
