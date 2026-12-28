import type { SessionStore } from "@/lib/session/store.interface";
import type { SessionService } from "@/lib/services/session.service";
import { broadcastToSession } from "@/lib/websocket/server";
import { WS_EVENTS } from "@/lib/websocket/events";
import { triggerBackgroundRegeneration, cancelPendingRegeneration } from "@/lib/queue-background-regen";

export async function leaveAndNotify(
  store: SessionStore,
  sessionService: SessionService,
  sessionId: string,
  userId: string
): Promise<void> {
  await sessionService.leaveSession(sessionId, userId);
  broadcastToSession(sessionId, WS_EVENTS.PARTICIPANT_LEFT, userId);

  const updatedSession = await store.get(sessionId);
  if (updatedSession && updatedSession.participants.length > 0) {
    triggerBackgroundRegeneration(sessionId, store);
  } else {
    cancelPendingRegeneration(sessionId);
  }
}
