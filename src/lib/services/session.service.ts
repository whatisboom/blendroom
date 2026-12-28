import { Session, Participant, SessionSettings, TasteProfile } from "@/types";
import { SessionStore } from "../session/store.interface";
import { generateSessionCode } from "../utils/session-code";
import { logErrorDetails } from "../utils/api-error-handler";
import { nanoid } from "nanoid";
import { TasteAnalysisService, buildSessionProfile } from "./taste-analysis.service";
import { QueueGenerationService } from "./queue-generation.service";
import { withSessionLock } from "../session/lock";
import { toClientQueue } from "../session/client-session";
import { errorDetails } from "@/lib/utils/log-error";

interface ParticipantOptions {
  shareTaste?: boolean;
}

/**
 * Service for managing sessions
 */
export class SessionService {
  private store: SessionStore;
  private tasteAnalysisService: TasteAnalysisService;
  private queueGenerationService: QueueGenerationService;

  /** The access token belongs to the user making the request */
  constructor(store: SessionStore, accessToken: string) {
    this.store = store;
    this.tasteAnalysisService = new TasteAnalysisService(accessToken);
    this.queueGenerationService = new QueueGenerationService();
  }

  /**
   * Create a new session
   */
  async createSession(
    hostId: string,
    hostName: string,
    options?: {
      settings?: Partial<SessionSettings>;
      customCode?: string; // Optional custom join code (premium feature)
      shareTaste?: boolean;
    }
  ): Promise<Session> {
    const sessionId = nanoid();

    // Use custom code if provided, otherwise generate one
    let code: string;
    if (options?.customCode) {
      code = this.validateCustomCode(options.customCode);
      // Check if custom code is already in use
      const existing = await this.store.getByCode(code);
      if (existing) {
        throw new Error("This code is already in use. Please choose a different one.");
      }
    } else {
      code = await this.generateUniqueCode();
    }

    const defaultSettings: SessionSettings = {
      voteToSkip: true,
      skipThreshold: Math.ceil(1 / 2), // 50% of participants
      ...options?.settings,
    };

    const host: Participant = {
      userId: hostId,
      name: hostName,
      joinedAt: Date.now(),
      isHost: true,
      isDJ: true,
      sharesTaste: options?.shareTaste === true,
    };

    const session: Session = {
      id: sessionId,
      code,
      hostId,
      participants: [host],
      djs: [hostId],
      settings: defaultSettings,
      queue: [],
      playedTracks: [],
      votes: {
        skip: [],
        like: [],
      },
      suggestedTracks: [],
      likedTracks: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      lastParticipantChange: Date.now(),
    };

    await this.store.set(sessionId, session);

    // Host taste and the first queue load in the background so creation returns quickly
    this.initializeSessionInBackground(sessionId, host).catch((err) => {
      console.error(`Failed to initialize session ${sessionId}:`, errorDetails(err));
    });

    return session;
  }

  /** Reads top items with the joiner's own token only when shareTaste is set; rejoining updates consent */
  async joinSession(
    code: string,
    userId: string,
    userName: string,
    options?: ParticipantOptions
  ): Promise<Session> {
    const found = await this.store.getByCode(code);

    if (!found) {
      throw new Error("Session not found");
    }

    const tasteProfile = options?.shareTaste
      ? await this.readTasteProfile(userId)
      : undefined;

    return withSessionLock(found.id, async () => {
      const session = await this.store.get(found.id);
      if (!session) {
        throw new Error("Session not found");
      }

      const existingParticipant = session.participants.find(
        (p) => p.userId === userId
      );

      if (existingParticipant) {
        existingParticipant.sharesTaste = tasteProfile !== undefined;
      } else {
        session.participants.push({
          userId,
          name: userName,
          joinedAt: Date.now(),
          isHost: false,
          isDJ: false,
          sharesTaste: tasteProfile !== undefined,
        });
        session.lastParticipantChange = Date.now();

        if (session.settings.voteToSkip) {
          session.settings.skipThreshold = Math.ceil(
            session.participants.length / 2
          );
        }
      }

      setTasteProfile(session, userId, tasteProfile);
      session.updatedAt = Date.now();

      await this.store.set(session.id, session);

      return session;
    });
  }

  /** Also deletes the participant's taste data, suggestions, votes and playback credentials */
  async leaveSession(sessionId: string, userId: string): Promise<void> {
    return withSessionLock(sessionId, () => this.leaveSessionLocked(sessionId, userId));
  }

  private async leaveSessionLocked(sessionId: string, userId: string): Promise<void> {
    const session = await this.store.get(sessionId);

    if (!session) {
      throw new Error("Session not found");
    }

    // Remove participant
    session.participants = session.participants.filter(
      (p) => p.userId !== userId
    );

    // Remove from DJs if applicable
    session.djs = session.djs.filter((id) => id !== userId);

    session.votes.skip = session.votes.skip.filter((v) => v.userId !== userId);
    session.votes.like = session.votes.like.filter((v) => v.userId !== userId);
    session.suggestedTracks = session.suggestedTracks.filter((s) => s.userId !== userId);
    pruneLikedTracks(session);
    setTasteProfile(session, userId, undefined);

    clearPlaybackOwnerIf(session, userId);
    for (const item of session.queue) {
      item.sourceUserIds = item.sourceUserIds?.filter((id) => id !== userId);
    }

    session.updatedAt = Date.now();
    session.lastParticipantChange = Date.now();

    // If host left and there are still participants, assign new host
    if (userId === session.hostId && session.participants.length > 0) {
      const newHost = session.participants[0];
      session.hostId = newHost.userId;
      newHost.isHost = true;
      newHost.isDJ = true;
      if (!session.djs.includes(newHost.userId)) {
        session.djs.push(newHost.userId);
      }
    }

    // If no participants left, delete session
    if (session.participants.length === 0) {
      await this.store.delete(sessionId);
    } else {
      if (session.settings.voteToSkip) {
        session.settings.skipThreshold = Math.ceil(
          session.participants.length / 2
        );
      }

      await this.store.set(sessionId, session);
    }

    try {
      await this.store.unindexUser(sessionId, userId);
    } catch (error) {
      console.error("[Session] Failed to unindex user:", errorDetails(error));
    }
  }

  /**
   * Get a session by ID
   */
  async getSession(sessionId: string): Promise<Session | null> {
    return this.store.get(sessionId);
  }

  /**
   * Get a session by code
   */
  async getSessionByCode(code: string): Promise<Session | null> {
    return this.store.getByCode(code);
  }

  /**
   * Delete a session (host only)
   */
  async deleteSession(sessionId: string, userId: string): Promise<void> {
    return withSessionLock(sessionId, () => this.deleteSessionLocked(sessionId, userId));
  }

  private async deleteSessionLocked(sessionId: string, userId: string): Promise<void> {
    const session = await this.store.get(sessionId);

    if (!session) {
      throw new Error("Session not found");
    }

    if (session.hostId !== userId) {
      throw new Error("Only the host can delete the session");
    }

    await this.store.delete(sessionId);
  }

  /**
   * Update session settings (host only)
   */
  async updateSettings(
    sessionId: string,
    userId: string,
    settings: Partial<SessionSettings>
  ): Promise<Session> {
    return withSessionLock(sessionId, () => this.updateSettingsLocked(sessionId, userId, settings));
  }

  private async updateSettingsLocked(
    sessionId: string,
    userId: string,
    settings: Partial<SessionSettings>
  ): Promise<Session> {
    const session = await this.store.get(sessionId);

    if (!session) {
      throw new Error("Session not found");
    }

    if (session.hostId !== userId) {
      throw new Error("Only the host can update settings");
    }

    session.settings = {
      ...session.settings,
      ...settings,
    };

    session.updatedAt = Date.now();

    await this.store.set(sessionId, session);

    return session;
  }

  /**
   * Add or remove DJ privileges (host only)
   */
  async manageDJ(
    sessionId: string,
    hostId: string,
    targetUserId: string,
    action: "add" | "remove"
  ): Promise<Session> {
    return withSessionLock(sessionId, () => this.manageDJLocked(sessionId, hostId, targetUserId, action));
  }

  /** A DJ who loses DJ rights also stops being the playback account */
  private async manageDJLocked(
    sessionId: string,
    hostId: string,
    targetUserId: string,
    action: "add" | "remove"
  ): Promise<Session> {
    const session = await this.store.get(sessionId);

    if (!session) {
      throw new Error("Session not found");
    }

    if (session.hostId !== hostId) {
      throw new Error("Only the host can manage DJ privileges");
    }

    // Can't remove host's DJ privileges
    if (targetUserId === hostId && action === "remove") {
      throw new Error("Cannot remove DJ privileges from host");
    }

    // Check if target user is in session
    const participant = session.participants.find(
      (p) => p.userId === targetUserId
    );

    if (!participant) {
      throw new Error("User not in session");
    }

    if (action === "add") {
      if (!session.djs.includes(targetUserId)) {
        session.djs.push(targetUserId);
        participant.isDJ = true;
      }
    } else {
      session.djs = session.djs.filter((id) => id !== targetUserId);
      participant.isDJ = false;
      clearPlaybackOwnerIf(session, targetUserId);
    }

    session.updatedAt = Date.now();

    await this.store.set(sessionId, session);

    return session;
  }

  /**
   * Validate custom code format
   * - Must be 4-12 characters
   * - Only alphanumeric and hyphens
   * - Case insensitive (converted to uppercase)
   */
  private validateCustomCode(code: string): string {
    const normalized = code.trim().toUpperCase();

    if (normalized.length < 4 || normalized.length > 12) {
      throw new Error("Code must be between 4 and 12 characters");
    }

    if (!/^[A-Z0-9-]+$/.test(normalized)) {
      throw new Error("Code can only contain letters, numbers, and hyphens");
    }

    return normalized;
  }

  /**
   * Generate a unique session code (auto-generated)
   */
  private async generateUniqueCode(): Promise<string> {
    let code: string;
    let exists = true;

    while (exists) {
      code = generateSessionCode();
      exists = (await this.store.getByCode(code)) !== null;
    }

    return code!;
  }

  /**
   * Check if user is host
   */
  isHost(session: Session, userId: string): boolean {
    return session.hostId === userId;
  }

  /**
   * Check if user is DJ
   */
  isDJ(session: Session, userId: string): boolean {
    return session.djs.includes(userId);
  }

  /**
   * Check if user is in session
   */
  isParticipant(session: Session, userId: string): boolean {
    return session.participants.some((p) => p.userId === userId);
  }

  /** A failed read leaves the participant in the session without taste data */
  private async readTasteProfile(userId: string): Promise<TasteProfile | undefined> {
    try {
      return await this.tasteAnalysisService.analyzeUserTaste(userId);
    } catch (error) {
      logErrorDetails("Taste Analysis", error);
      return undefined;
    }
  }

  private async initializeSessionInBackground(
    sessionId: string,
    host: Participant
  ): Promise<void> {
    console.log(`[SessionInit] Starting background initialization for session ${sessionId}`);

    try {
      const tasteProfile = host.sharesTaste
        ? await this.readTasteProfile(host.userId)
        : undefined;

      const session = await withSessionLock(sessionId, async () => {
        const current = await this.store.get(sessionId);
        if (!current) {
          return null;
        }

        const storedHost = current.participants.find((p) => p.userId === host.userId);
        if (storedHost) {
          storedHost.sharesTaste = tasteProfile !== undefined;
          setTasteProfile(current, host.userId, tasteProfile);
        } else if (!current.profile) {
          current.profile = buildSessionProfile([]);
        }

        current.queue = this.queueGenerationService.regenerateQueue(current);
        current.updatedAt = Date.now();
        await this.store.set(sessionId, current);
        return current;
      });
      if (!session) {
        return;
      }
      console.log(`[SessionInit] Generated initial queue with ${session.queue.length} tracks for session ${sessionId}`);

      const { broadcastToSession } = await import("../websocket/server");
      const { WS_EVENTS } = await import("../websocket/events");
      broadcastToSession(sessionId, WS_EVENTS.QUEUE_UPDATED, toClientQueue(session.queue));
    } catch (error) {
      logErrorDetails("SessionInit", error);
      // Session remains valid without queue - user can generate manually
    }
  }
}

/** Pass undefined to remove the participant's profile */
export function setTasteProfile(
  session: Session,
  userId: string,
  tasteProfile: TasteProfile | undefined
): void {
  const others = (session.profile?.tasteProfiles ?? []).filter(
    (p) => p.userId !== userId
  );
  session.profile = buildSessionProfile(
    tasteProfile ? [...others, tasteProfile] : others
  );
}

export function pruneLikedTracks(session: Session): void {
  const likedIds = new Set(session.votes.like.map((v) => v.trackId));
  session.likedTracks = session.likedTracks.filter((t) => likedIds.has(t.id));
}

/** Deletes the playback account's tokens and the device it controlled */
export function clearPlaybackOwnerIf(session: Session, userId: string): void {
  if (session.playbackOwner?.userId !== userId) return;
  session.playbackOwner = undefined;
  session.nowPlaying = undefined;
  session.deviceUpcoming = undefined;
  session.activeDeviceId = undefined;
  session.activeDeviceName = undefined;
  session.activeDeviceType = undefined;
}
