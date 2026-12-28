import { Session } from "@/types";
import { SessionStore } from "./store.interface";
import { SESSION_TTL_SECONDS } from "../constants";

/**
 * In-memory session store implementation
 * Good for development and MVP with small user base
 * NOTE: Data is lost on server restart
 */
export class InMemoryStore implements SessionStore {
  private sessions: Map<string, Session> = new Map();
  private codeToId: Map<string, string> = new Map();
  private expiresAt: Map<string, number> = new Map();

  constructor(private readonly now: () => number = Date.now) {}

  async get(sessionId: string): Promise<Session | null> {
    return this.live(sessionId);
  }

  async getByCode(code: string): Promise<Session | null> {
    const sessionId = this.codeToId.get(code);
    if (!sessionId) return null;
    return this.live(sessionId);
  }

  async set(sessionId: string, session: Session): Promise<void> {
    this.liveSessions();
    this.sessions.set(sessionId, session);
    this.codeToId.set(session.code, sessionId);
    this.expiresAt.set(sessionId, this.now() + SESSION_TTL_SECONDS * 1000);
  }

  async setKeepingExpiry(sessionId: string, session: Session): Promise<void> {
    if (this.live(sessionId) === null) return;
    this.sessions.set(sessionId, session);
  }

  async delete(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (session) {
      this.codeToId.delete(session.code);
    }
    this.sessions.delete(sessionId);
    this.expiresAt.delete(sessionId);
  }

  async list(): Promise<Session[]> {
    return this.liveSessions();
  }

  async exists(sessionId: string): Promise<boolean> {
    return this.live(sessionId) !== null;
  }

  async getByUserId(userId: string): Promise<Session[]> {
    return this.liveSessions().filter((session) =>
      session.participants.some((p) => p.userId === userId)
    );
  }

  async unindexUser(): Promise<void> {}

  /** Expired sessions are deleted on access, matching Redis key expiry */
  private live(sessionId: string): Session | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;

    if ((this.expiresAt.get(sessionId) ?? 0) <= this.now()) {
      this.codeToId.delete(session.code);
      this.sessions.delete(sessionId);
      this.expiresAt.delete(sessionId);
      return null;
    }

    return session;
  }

  private liveSessions(): Session[] {
    return Array.from(this.sessions.keys())
      .map((id) => this.live(id))
      .filter((s): s is Session => s !== null);
  }
}
