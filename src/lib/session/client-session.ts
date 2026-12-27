import type { ClientSession, Session } from "@/types";

export function toClientSession(session: Session): ClientSession {
  const clientSession: Session = { ...session };
  delete clientSession.profile;
  return clientSession;
}
