import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { getSessionPlaybackState } from "@/lib/playback/state";
import { playbackErrorResponse } from "@/lib/playback/request";

/**
 * GET /api/playback/state?sessionId=
 * What the session's device is playing, read with the device owner's account
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.accessToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const sessionId = req.nextUrl.searchParams.get("sessionId");
    if (!sessionId) {
      return NextResponse.json({ error: "sessionId is required" }, { status: 400 });
    }

    const store = getStore();
    const targetSession = await store.get(sessionId);
    if (!targetSession) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    if (!targetSession.participants.some((p) => p.userId === session.user.id)) {
      return NextResponse.json({ error: "Not a participant of this session" }, { status: 403 });
    }

    const state = await getSessionPlaybackState(targetSession, store);
    return NextResponse.json({ state });
  } catch (error) {
    return playbackErrorResponse(error, "Playback State");
  }
}
