import type { ClientSession, QueueItem, Session } from "@/types";

/** Which participants a track came from is derived from their taste data, so it stays on the server */
export function toClientQueue(queue: QueueItem[]): QueueItem[] {
  return queue.map((item) => {
    const copy = { ...item };
    delete copy.sourceUserIds;
    return copy;
  });
}

export function toClientSession(session: Session): ClientSession {
  const clientSession: ClientSession & Partial<Session> = { ...session, queue: toClientQueue(session.queue) };
  delete clientSession.profile;
  delete clientSession.playbackOwner;
  delete clientSession.deviceUpcoming;
  delete clientSession.suggestedTracks;
  return clientSession;
}
