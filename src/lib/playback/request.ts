import { NextResponse } from "next/server";
import type { Session } from "@/types";
import type { SessionStore } from "@/lib/session/store.interface";
import { createErrorResponse, isSpotifyError } from "@/lib/utils/api-error-handler";
import { getPlaybackAccessToken } from "./owner";

export const NO_PLAYBACK_DEVICE = "No playback device is connected for this session";

type PlaybackAccess =
  | { ok: true; session: Session; accessToken: string }
  | { ok: false; response: NextResponse };

function deny(status: number, error: string): PlaybackAccess {
  return { ok: false, response: NextResponse.json({ error }, { status }) };
}

export async function authorizePlayback(
  store: SessionStore,
  sessionId: string,
  userId: string,
  role: "dj" | "participant"
): Promise<PlaybackAccess> {
  const session = await store.get(sessionId);
  if (!session) {
    return deny(404, "Session not found");
  }

  if (role === "dj" && !session.djs.includes(userId)) {
    return deny(403, "Only DJs can control playback");
  }
  if (role === "participant" && !session.participants.some((p) => p.userId === userId)) {
    return deny(403, "Not a participant of this session");
  }

  const accessToken = await getPlaybackAccessToken(session, store);
  if (!accessToken) {
    return deny(409, NO_PLAYBACK_DEVICE);
  }

  return { ok: true, session, accessToken };
}

export function playbackErrorResponse(error: unknown, context: string): NextResponse {
  if (isSpotifyError(error) && error.statusCode === 404) {
    console.error(`[${context}] Spotify device not found:`, error.body?.error?.message);
    return NextResponse.json(
      { error: "The playback device is offline. Open Spotify on it and connect it again." },
      { status: 404 }
    );
  }
  return createErrorResponse(error, context);
}
