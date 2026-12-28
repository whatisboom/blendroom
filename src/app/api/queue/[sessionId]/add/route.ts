import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { withSessionLock } from "@/lib/session/lock";
import { toClientQueue } from "@/lib/session/client-session";
import { SessionService } from "@/lib/services/session.service";
import { SpotifyService } from "@/lib/services/spotify.service";
import { broadcastToSession } from "@/lib/websocket/server";
import { z } from "zod";
import { toTrack } from "@/lib/utils/track";
import { triggerBackgroundRegeneration } from "@/lib/queue-background-regen";
import type { SessionStore } from "@/lib/session/store.interface";
import type { QueueItem, Session, SuggestedTrack, Track } from "@/types";
import { errorDetails } from "@/lib/utils/log-error";

const addTrackSchema = z.object({
  trackId: z.string().min(1),
});

/**
 * POST /api/queue/[sessionId]/add
 * DJs add the track to the queue; other participants suggest it to the blend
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

    // Parse and validate request body
    const body = await req.json();
    const validation = addTrackSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { error: "Invalid request body", details: validation.error.errors },
        { status: 400 }
      );
    }

    const { trackId } = validation.data;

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

      if (!sessionService.isParticipant(targetSession, session.user.id)) {
        return NextResponse.json(
          { error: "Not a participant of this session" },
          { status: 403 }
        );
      }

      const spotifyService = new SpotifyService(session.accessToken);
      const track = await spotifyService.getTrack(trackId);

      if (!track) {
        return NextResponse.json(
          { error: "Track not found" },
          { status: 404 }
        );
      }

      if (!sessionService.isDJ(targetSession, session.user.id)) {
        return suggestTrack(targetSession, session.user.id, toTrack(track), store);
      }

      const queueItem: QueueItem = {
        track: toTrack(track),
        position: targetSession.queue.length,
        addedBy: session.user.id,
        addedAt: Date.now(),
        isStable: false,
        sourceUserIds: [session.user.id],
      };

      // Add to queue
      targetSession.queue.push(queueItem);
      targetSession.updatedAt = Date.now();

      await store.set(sessionId, targetSession);

      // Broadcast queue update to all session participants
      broadcastToSession(sessionId, "queue_updated", toClientQueue(targetSession.queue));

      return NextResponse.json({
        queue: toClientQueue(targetSession.queue),
        added: toClientQueue([queueItem])[0],
      });
    });
  } catch (error) {
    console.error("Error adding track to queue:", errorDetails(error));

    if (error instanceof Error) {
      return NextResponse.json(
        { error: error.message },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

async function suggestTrack(
  session: Session,
  userId: string,
  track: Track,
  store: SessionStore
): Promise<NextResponse> {
  const alreadyQueued = session.queue.some((item) => item.track.id === track.id);
  const alreadySuggested = session.suggestedTracks.some(
    (s) => s.track.id === track.id && s.userId === userId
  );

  const suggestion: SuggestedTrack = { track, userId, suggestedAt: Date.now() };

  if (!alreadyQueued && !alreadySuggested) {
    session.suggestedTracks.push(suggestion);
    session.updatedAt = Date.now();
    await store.set(session.id, session);
    triggerBackgroundRegeneration(session.id, store);
  }

  return NextResponse.json({ suggested: suggestion, alreadyQueued });
}
