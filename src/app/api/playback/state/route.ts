import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { withSessionLock } from "@/lib/session/lock";
import { getSessionPlaybackState } from "@/lib/playback/state";
import { ensurePlaybackMonitor } from "@/lib/playback/monitor";
import { playbackErrorResponse } from "@/lib/playback/request";
import { isSessionDevice } from "@/lib/utils/playback";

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
    const userId = session.user.id;

    return await withSessionLock(sessionId, async () => {
      const targetSession = await store.get(sessionId);
      if (!targetSession) {
        return NextResponse.json({ error: "Session not found" }, { status: 404 });
      }

      if (!targetSession.participants.some((p) => p.userId === userId)) {
        return NextResponse.json({ error: "Not a participant of this session" }, { status: 403 });
      }

      if (!targetSession.playbackOwner) {
        return NextResponse.json({ state: null });
      }
      ensurePlaybackMonitor(sessionId, store);

      const state = await getSessionPlaybackState(targetSession, store);
      const onSessionDevice = state !== null && isSessionDevice(targetSession, state);
      return NextResponse.json({ state: onSessionDevice ? state : null });
    });
  } catch (error) {
    return playbackErrorResponse(error, "Playback State");
  }
}
