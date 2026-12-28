import { type NextAuthOptions } from "next-auth";
import { type JWT } from "next-auth/jwt";
import SpotifyProvider from "next-auth/providers/spotify";
import { refreshSpotifyToken } from "@/lib/spotify/token";
import { errorDetails } from "@/lib/utils/log-error";

/**
 * Spotify scopes needed for the app:
 * - user-top-read: Get user's top tracks and artists
 * - user-read-playback-state: Read playback state
 * - user-modify-playback-state: Control playback
 * - user-read-currently-playing: Read the current track
 */
const SPOTIFY_SCOPES = [
  "user-top-read",
  "user-read-playback-state",
  "user-modify-playback-state",
  "user-read-currently-playing",
].join(" ");

// server.ts refuses to start without these; `next build` imports this module with no secrets present
const SPOTIFY_CLIENT_ID = process.env.SPOTIFY_CLIENT_ID ?? "";
const SPOTIFY_CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET ?? "";

// next-auth forwards unauthenticated client posts to this logger, so the code is untrusted
function safeLogCode(code: unknown): string {
  return typeof code === "string" && /^[A-Z0-9_]{1,64}$/.test(code) ? code : "UNRECOGNIZED_CODE";
}

export const authOptions: NextAuthOptions = {
  providers: [
    SpotifyProvider({
      clientId: SPOTIFY_CLIENT_ID,
      clientSecret: SPOTIFY_CLIENT_SECRET,
      authorization: {
        params: {
          scope: SPOTIFY_SCOPES,
        },
      },
    }),
  ],
  callbacks: {
    async jwt({ token, account, profile }) {
      // Initial sign in
      if (account && profile) {
        return {
          ...token,
          accessToken: account.access_token,
          refreshToken: account.refresh_token,
          accessTokenExpires: account.expires_at ? account.expires_at * 1000 : Date.now() + 3600 * 1000,
          spotifyId: profile.id,
        };
      }

      // Return previous token if the access token has not expired yet
      if (typeof token.accessTokenExpires === 'number' && Date.now() < token.accessTokenExpires) {
        return token;
      }

      // Access token has expired, try to refresh it
      return refreshAccessToken(token);
    },
    async session({ session, token }) {
      // Send properties to the client
      session.user.id = typeof token.sub === 'string' ? token.sub : '';
      session.user.spotifyId = typeof token.spotifyId === 'string' ? token.spotifyId : '';
      session.accessToken = typeof token.accessToken === 'string' ? token.accessToken : '';
      session.error = typeof token.error === 'string' ? token.error : undefined;

      return session;
    },
  },
  pages: {
    signIn: "/login",
  },
  session: {
    strategy: "jwt",
  },
  logger: {
    error(code, metadata) {
      // Posts to /api/auth/_log arrive as plain strings; only a real Error came from the server
      const error = metadata instanceof Error ? metadata : metadata?.error;
      if (error instanceof Error) {
        console.error(`[NextAuth] ${safeLogCode(code)}`, errorDetails(error));
      } else {
        console.error(`[NextAuth] ${safeLogCode(code)}`);
      }
    },
    warn(code) {
      console.warn(`[NextAuth] ${safeLogCode(code)}`);
    },
    debug() {},
  },
};

async function refreshAccessToken(token: JWT): Promise<JWT> {
  try {
    if (typeof token.refreshToken !== "string") {
      throw new Error("No refresh token available");
    }

    const refreshed = await refreshSpotifyToken(token.refreshToken);

    return {
      ...token,
      accessToken: refreshed.accessToken,
      accessTokenExpires: refreshed.expiresAt,
      refreshToken: refreshed.refreshToken,
    };
  } catch (error) {
    console.error("Error refreshing access token:", errorDetails(error));

    return {
      ...token,
      error: "RefreshAccessTokenError",
    };
  }
}
