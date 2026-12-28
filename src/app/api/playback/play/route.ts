import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { SpotifyService } from "@/lib/services/spotify.service";
import { authorizePlayback, playbackErrorResponse } from "@/lib/playback/request";
import { withSessionLock } from "@/lib/session/lock";
import { getSessionPlaybackState, invalidatePlaybackState } from "@/lib/playback/state";
import { broadcastPlayback, isSessionDevice, playQueueFrom } from "@/lib/utils/playback";
import { ensurePlaybackMonitor } from "@/lib/playback/monitor";
import { z } from "zod";

const playSchema = z.object({
  sessionId: z.string().min(1),
});

/**
 * POST /api/playback/play
 * Resume the paused track, or start the session queue (DJ only)
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.accessToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body: unknown = await req.json();
    const validation = playSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: "Invalid request body", details: validation.error.errors },
        { status: 400 }
      );
    }

    const { sessionId } = validation.data;
    const store = getStore();
    const userId = session.user.id;

    return await withSessionLock(sessionId, async () => {
      const access = await authorizePlayback(store, sessionId, userId, "dj");
      if (!access.ok) return access.response;
      const { session: targetSession, accessToken } = access;

      if (targetSession.nowPlaying) {
        invalidatePlaybackState(sessionId);
        const state = await getSessionPlaybackState(targetSession, store);
        const onCurrentTrack =
          state?.item?.id === targetSession.nowPlaying.trackId && isSessionDevice(targetSession, state);
        if (state && onCurrentTrack) {
          if (!state.is_playing) {
            await new SpotifyService(accessToken).play(targetSession.activeDeviceId);
          }
          ensurePlaybackMonitor(sessionId, store);
          await broadcastPlayback(sessionId, store);
          return NextResponse.json({ success: true, resumed: true });
        }
      }

      if (targetSession.queue.length === 0) {
        return NextResponse.json({ error: "Queue is empty" }, { status: 400 });
      }

      await playQueueFrom(targetSession, store, accessToken, 0);
      ensurePlaybackMonitor(sessionId, store);
      return NextResponse.json({ success: true, resumed: false });
    });
  } catch (error) {
    return playbackErrorResponse(error, "Playback Play");
  }
}
