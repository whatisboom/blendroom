import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { withSessionLock } from "@/lib/session/lock";
import { toClientQueue } from "@/lib/session/client-session";
import { SessionService } from "@/lib/services/session.service";
import { QueueGenerationService } from "@/lib/services/queue-generation.service";
import { broadcastToSession } from "@/lib/websocket/server";
import { createErrorResponse } from "@/lib/utils/api-error-handler";

/**
 * POST /api/queue/[sessionId]/generate
 * Manually trigger queue generation (DJ only)
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  try {
    // Check authentication
    const session = await getServerSession(authOptions);
    if (!session || !session.accessToken) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    const { sessionId } = await params;

    return await withSessionLock(sessionId, async () => {
      // Get session
      const store = getStore();
      const sessionService = new SessionService(store, session.accessToken);
      const targetSession = await sessionService.getSession(sessionId);

      if (!targetSession) {
        return NextResponse.json(
          { error: "Session not found" },
          { status: 404 }
        );
      }

      // Check if user is DJ
      if (!sessionService.isDJ(targetSession, session.user.id)) {
        return NextResponse.json(
          { error: "Only DJs can generate the queue" },
          { status: 403 }
        );
      }

      const previousIds = new Set(targetSession.queue.map((item) => item.track.id));
      targetSession.queue = new QueueGenerationService().regenerateQueue(targetSession);

      targetSession.updatedAt = Date.now();

      await store.set(sessionId, targetSession);

      // Broadcast queue update to all session participants
      broadcastToSession(sessionId, "queue_updated", toClientQueue(targetSession.queue));

      return NextResponse.json({
        queue: toClientQueue(targetSession.queue),
        generated: targetSession.queue.filter((item) => !previousIds.has(item.track.id)).length,
      });
    });
  } catch (error) {
    return createErrorResponse(error, "Queue Generate");
  }
}
