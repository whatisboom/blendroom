import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { SessionService } from "@/lib/services/session.service";
import { leaveAndNotify } from "@/lib/services/leave-and-notify";
import { createErrorResponse } from "@/lib/utils/api-error-handler";

/**
 * POST /api/account/disconnect
 * Leaves every session the caller is in, deleting their data there; the client signs out after.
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

    // The Redis user index keeps sessions the user already left, so check membership
    const joined = (await store.getByUserId(userId)).filter((session) =>
      session.participants.some((p) => p.userId === userId)
    );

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
      console.error("[Disconnect] Failed to leave sessions:", failures);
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
