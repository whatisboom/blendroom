import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { broadcastToSession } from "@/lib/websocket/server";
import { authorizePlayback, playbackErrorResponse } from "@/lib/playback/request";
import { withSessionLock } from "@/lib/playback/lock";
import { skipCurrentTrack } from "@/lib/utils/playback";
import { z } from "zod";

const voteSkipSchema = z.object({
  sessionId: z.string().min(1),
  trackId: z.string().min(1),
});

/**
 * POST /api/vote/skip
 * Vote to skip the current track; reaching the threshold skips it on the session's device
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.accessToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body: unknown = await req.json();
    const validation = voteSkipSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: "Invalid request body", details: validation.error.errors },
        { status: 400 }
      );
    }

    const { sessionId, trackId } = validation.data;
    const store = getStore();
    const userId = session.user.id;

    return await withSessionLock(sessionId, async () => {
      const access = await authorizePlayback(store, sessionId, userId, "participant");
      if (!access.ok) return access.response;
      const { session: targetSession, accessToken } = access;

      if (!targetSession.settings.voteToSkip) {
        return NextResponse.json(
          { error: "Vote to skip is disabled for this session" },
          { status: 400 }
        );
      }

      if (targetSession.nowPlaying && targetSession.nowPlaying.trackId !== trackId) {
        return NextResponse.json(
          { error: "That track is no longer playing" },
          { status: 409 }
        );
      }

      const alreadyVoted = targetSession.votes.skip.some(
        (v) => v.userId === userId && v.trackId === trackId
      );
      if (alreadyVoted) {
        return NextResponse.json(
          { error: "Already voted to skip this track" },
          { status: 400 }
        );
      }

      targetSession.votes.skip.push({ userId, trackId, timestamp: Date.now() });
      const voteCount = targetSession.votes.skip.filter((v) => v.trackId === trackId).length;
      const threshold = targetSession.settings.skipThreshold;

      if (voteCount >= threshold) {
        broadcastToSession(sessionId, "track_skipped", { voteCount });
        await skipCurrentTrack(targetSession, store, accessToken);
        return NextResponse.json({ success: true, skipped: true, voteCount, threshold });
      }

      targetSession.updatedAt = Date.now();
      await store.set(sessionId, targetSession);
      broadcastToSession(sessionId, "vote_updated", { type: "skip", count: voteCount, threshold });

      return NextResponse.json({ success: true, skipped: false, voteCount, threshold });
    });
  } catch (error) {
    return playbackErrorResponse(error, "Vote Skip");
  }
}
