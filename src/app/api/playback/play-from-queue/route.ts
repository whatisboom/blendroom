import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { authorizePlayback, playbackErrorResponse } from "@/lib/playback/request";
import { withSessionLock } from "@/lib/playback/lock";
import { playQueueFrom } from "@/lib/utils/playback";
import { z } from "zod";

const playFromQueueSchema = z.object({
  sessionId: z.string().min(1),
  position: z.number().int().min(0),
});

/**
 * POST /api/playback/play-from-queue
 * Jump to a queue position; the tracks before it count as played (DJ only)
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.accessToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body: unknown = await req.json();
    const validation = playFromQueueSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: "Invalid request body", details: validation.error.errors },
        { status: 400 }
      );
    }

    const { sessionId, position } = validation.data;
    const store = getStore();
    const userId = session.user.id;

    return await withSessionLock(sessionId, async () => {
      const access = await authorizePlayback(store, sessionId, userId, "dj");
      if (!access.ok) return access.response;

      if (position >= access.session.queue.length) {
        return NextResponse.json({ error: "Invalid queue position" }, { status: 400 });
      }

      await playQueueFrom(access.session, store, access.accessToken, position);
      return NextResponse.json({ success: true });
    });
  } catch (error) {
    return playbackErrorResponse(error, "Playback Play From Queue");
  }
}
