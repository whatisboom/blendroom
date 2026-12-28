import SpotifyWebApi from "spotify-web-api-node";
import { SPOTIFY_CALL_TIMEOUT_MS } from "@/lib/constants";

/**
 * Create an authenticated Spotify API client
 */
export function createSpotifyClient(accessToken: string): SpotifyWebApi {
  const client = new SpotifyWebApi({
    clientId: process.env.SPOTIFY_CLIENT_ID,
    clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
  });

  client.setAccessToken(accessToken);

  return client;
}

/** Carries `statusCode`, so API routes answer 504 for it like any other Spotify error */
export class SpotifyTimeoutError extends Error {
  readonly statusCode = 504;

  constructor(timeoutMs: number) {
    super(`Spotify did not answer within ${timeoutMs}ms`);
    this.name = "SpotifyTimeoutError";
  }
}

interface QueuedCall {
  expired: () => boolean;
  run: () => Promise<void>;
}

/**
 * Rate limiter for Spotify API calls
 * Spotify rate limit: ~180 requests per minute
 */
export class RateLimiter {
  private queue: QueuedCall[] = [];
  private processing = false;
  private requestCount = 0;
  private resetTime = Date.now() + 60000; // Reset every minute
  private readonly maxRequests = 150; // Conservative limit

  constructor(private readonly timeoutMs: number = SPOTIFY_CALL_TIMEOUT_MS) {}

  /** Rejects once the deadline passes, counting the wait for a slot, so a caller holding the session lock always gets it back */
  async execute<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let timedOut = false;
      let finished: () => void = () => {};
      const settled = new Promise<void>((done) => {
        finished = done;
      });
      const timer = setTimeout(() => {
        timedOut = true;
        reject(new SpotifyTimeoutError(this.timeoutMs));
        finished();
      }, this.timeoutMs);

      this.queue.push({
        expired: () => timedOut,
        run: async () => {
          new Promise<T>((started) => started(fn()))
            .then(resolve, reject)
            .finally(() => {
              clearTimeout(timer);
              finished();
            });
          await settled;
        },
      });

      if (!this.processing) {
        this.processQueue();
      }
    });
  }

  private async processQueue(): Promise<void> {
    if (this.processing || this.queue.length === 0) {
      return;
    }

    this.processing = true;

    while (this.queue.length > 0) {
      const call = this.queue.shift();
      if (!call || call.expired()) continue;

      // Reset counter if minute has passed
      if (Date.now() > this.resetTime) {
        this.requestCount = 0;
        this.resetTime = Date.now() + 60000;
      }

      // Wait if we've hit the rate limit
      if (this.requestCount >= this.maxRequests) {
        const waitTime = this.resetTime - Date.now();
        if (waitTime > 0) {
          await new Promise((resolve) => setTimeout(resolve, waitTime));
        }
        this.requestCount = 0;
        this.resetTime = Date.now() + 60000;
      }

      // A caller that gave up while we waited must not have its request sent after all
      if (call.expired()) continue;

      this.requestCount++;
      await call.run();
    }

    this.processing = false;
  }
}

// Singleton rate limiter instance
export const spotifyRateLimiter = new RateLimiter();
