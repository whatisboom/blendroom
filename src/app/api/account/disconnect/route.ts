import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { withSessionLock } from "@/lib/session/lock";
import { SessionService } from "@/lib/services/session.service";
import { leaveAndNotify } from "@/lib/services/leave-and-notify";
import { createErrorResponse } from "@/lib/utils/api-error-handler";
import type { Session } from "@/types";
import { errorDetails } from "@/lib/utils/log-error";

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
    const isMember = (session: Session | null) => session?.participants.some((p) => p.userId === userId) ?? false;
    const joined: string[] = [];
    for (const indexed of await store.getByUserId(userId)) {
      if (isMember(indexed)) {
        joined.push(indexed.id);
        continue;
      }
      try {
        // A rejoin since the index was read must keep its entry, so decide on a fresh read
        await withSessionLock(indexed.id, async () => {
          if (isMember(await store.get(indexed.id))) {
            joined.push(indexed.id);
            return;
          }
          await store.unindexUser(indexed.id, userId);
        });
      } catch (error) {
        console.error("[Disconnect] Failed to unindex user:", errorDetails(error));
      }
    }

    const failures: unknown[] = [];
    for (const sessionId of joined) {
      try {
        await leaveAndNotify(store, sessionService, sessionId, userId);
      } catch (error) {
        if (error instanceof Error && error.message === "Session not found") continue;
        failures.push(error);
      }
    }

    if (failures.length > 0) {
      console.error(
        "[Disconnect] Failed to leave sessions:",
        failures.map((failure) => errorDetails(failure))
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
