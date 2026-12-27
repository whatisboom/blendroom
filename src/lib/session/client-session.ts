import type { ClientSession, Session } from "@/types";

export function toClientSession(session: Session): ClientSession {
  const clientSession: Session = { ...session };
  delete clientSession.profile;
  delete clientSession.playbackOwner;
  return clientSession;
}
