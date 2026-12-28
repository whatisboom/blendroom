import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { SpotifyService } from "@/lib/services/spotify.service";
import { authorizePlayback, playbackErrorResponse } from "@/lib/playback/request";
import { broadcastPlayback } from "@/lib/utils/playback";
import { withSessionLock } from "@/lib/session/lock";
import { z } from "zod";

const pauseSchema = z.object({
  sessionId: z.string().min(1),
});

/**
 * POST /api/playback/pause
 * Pause the session's device (DJ only)
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.accessToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body: unknown = await req.json();
    const validation = pauseSchema.safeParse(body);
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

      await new SpotifyService(access.accessToken).pause(access.session.activeDeviceId);
      await broadcastPlayback(sessionId, store);
      return NextResponse.json({ success: true });
    });
  } catch (error) {
    return playbackErrorResponse(error, "Playback Pause");
  }
}
