import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { SessionService } from "@/lib/services/session.service";
import { leaveAndNotify } from "@/lib/services/leave-and-notify";
import { createErrorResponse } from "@/lib/utils/api-error-handler";
import type { Session } from "@/types";

/**
 * POST /api/account/disconnect
 * Leaves every session the caller is in, deleting their data there.
 */
export async function POST() {
  try {
    const authSession = await getServerSession(authOptions);
    if (!authSession?.accessToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = authSession.user.id;
    const store = getStore();
    const sessionService = new SessionService(store, authSession.accessToken);

    // The user index can lag behind the session, so check membership
    const joined: Session[] = [];
    for (const session of await store.getByUserId(userId)) {
      if (session.participants.some((p) => p.userId === userId)) {
        joined.push(session);
        continue;
      }
      try {
        await store.unindexUser(session.id, userId);
      } catch (error) {
        console.error("[Disconnect] Failed to unindex user:", error instanceof Error ? error.message : error);
      }
    }

    const failures: unknown[] = [];
    for (const session of joined) {
      try {
        await leaveAndNotify(store, sessionService, session.id, userId);
      } catch (error) {
        if (error instanceof Error && error.message === "Session not found") continue;
        failures.push(error);
      }
    }

    if (failures.length > 0) {
      console.error(
        "[Disconnect] Failed to leave sessions:",
        failures.map((failure) => (failure instanceof Error ? failure.message : failure))
      );
      return NextResponse.json(
        { error: "Could not remove you from every session. Try again." },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    return createErrorResponse(error, "Disconnect");
  }
}
