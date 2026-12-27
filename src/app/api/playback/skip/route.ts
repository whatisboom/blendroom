import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { authorizePlayback, playbackErrorResponse } from "@/lib/playback/request";
import { withSessionLock } from "@/lib/playback/lock";
import { skipCurrentTrack } from "@/lib/utils/playback";
import { z } from "zod";

const skipSchema = z.object({
  sessionId: z.string().min(1),
});

/**
 * POST /api/playback/skip
 * Skip to the next track in the session queue (DJ only)
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.accessToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body: unknown = await req.json();
    const validation = skipSchema.safeParse(body);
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

      await skipCurrentTrack(access.session, store, access.accessToken);
      return NextResponse.json({ success: true });
    });
  } catch (error) {
    return playbackErrorResponse(error, "Playback Skip");
  }
}
