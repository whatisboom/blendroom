import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { SessionService } from "@/lib/services/session.service";
import { broadcastToSession } from "@/lib/websocket/server";
import { WS_EVENTS } from "@/lib/websocket/events";
import { triggerBackgroundRegeneration } from "@/lib/queue-background-regen";
import { z } from "zod";
import { errorDetails } from "@/lib/utils/log-error";

// Joining with consent reads the user's top items from Spotify
export const maxDuration = 60;

const joinSessionSchema = z.object({
  code: z.string().min(1),
  shareTaste: z.boolean().optional(),
});

/**
 * POST /api/session/join
 * Join an existing session
 */
export async function POST(req: NextRequest) {
  try {
    // Check authentication
    const session = await getServerSession(authOptions);
    if (!session || !session.accessToken) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    // Parse and validate request body
    const body = await req.json();
    const validation = joinSessionSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { error: "Invalid request body", details: validation.error.errors },
        { status: 400 }
      );
    }

    const { code, shareTaste } = validation.data;

    // Create session service
    const store = getStore();
    const sessionService = new SessionService(store, session.accessToken);

    // Join session
    const joinedSession = await sessionService.joinSession(
      code.toUpperCase(),
      session.user.id,
      session.user.name || "Unknown",
      { shareTaste: shareTaste === true }
    );

    // Broadcast participant joined event to all clients in the session
    const newParticipant = joinedSession.participants.find(
      (p) => p.userId === session.user.id
    );
    if (newParticipant) {
      broadcastToSession(joinedSession.id, WS_EVENTS.PARTICIPANT_JOINED, newParticipant);
    }

    // Trigger background queue regeneration
    triggerBackgroundRegeneration(joinedSession.id, store);

    return NextResponse.json({
      session: {
        id: joinedSession.id,
        code: joinedSession.code,
        hostId: joinedSession.hostId,
        participants: joinedSession.participants,
        djs: joinedSession.djs,
        settings: joinedSession.settings,
      },
    });
  } catch (error) {
    console.error("Error joining session:", errorDetails(error));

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
