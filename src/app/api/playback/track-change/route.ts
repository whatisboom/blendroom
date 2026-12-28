import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { authorizePlayback, playbackErrorResponse } from "@/lib/playback/request";
import { withSessionLock } from "@/lib/session/lock";
import { syncWithDevice } from "@/lib/utils/playback";
import { z } from "zod";

const trackChangeSchema = z.object({
  sessionId: z.string().min(1),
  trackId: z.string().min(1).optional(),
});

/**
 * POST /api/playback/track-change
 * A participant saw the device move to a new track; the server checks the device itself
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.accessToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body: unknown = await req.json();
    const validation = trackChangeSchema.safeParse(body);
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
      const access = await authorizePlayback(store, sessionId, userId, "participant");
      if (!access.ok) return access.response;

      const outcome = await syncWithDevice(access.session, store, access.accessToken);
      return NextResponse.json({ success: true, outcome });
    });
  } catch (error) {
    return playbackErrorResponse(error, "Playback Track Change");
  }
}
