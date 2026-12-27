import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { getToken } from "next-auth/jwt";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { withSessionLock } from "@/lib/session/lock";
import { SpotifyService } from "@/lib/services/spotify.service";
import { invalidatePlaybackState } from "@/lib/playback/state";
import { ensurePlaybackMonitor } from "@/lib/playback/monitor";
import { playbackErrorResponse } from "@/lib/playback/request";
import { z } from "zod";

const initSchema = z.object({
  sessionId: z.string().min(1),
  deviceId: z.string().min(1).optional(),
});

/**
 * POST /api/playback/init
 * Without deviceId: lists the DJ's Spotify devices. With deviceId: connects that device, and the
 * DJ who picks it becomes the account every playback call uses
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.accessToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body: unknown = await req.json();
    const validation = initSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: "Invalid request body", details: validation.error.errors },
        { status: 400 }
      );
    }

    const { sessionId, deviceId } = validation.data;
    const userId = session.user.id;
    const store = getStore();

    const existing = await store.get(sessionId);
    if (!existing) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
    if (!existing.djs.includes(userId)) {
      return NextResponse.json({ error: "Only DJs can initialize playback" }, { status: 403 });
    }

    const devices = await new SpotifyService(session.accessToken).getDevices();
    if (devices.length === 0) {
      return NextResponse.json(
        { error: "No active Spotify devices found. Please open Spotify on a device first." },
        { status: 400 }
      );
    }

    if (!deviceId) {
      return NextResponse.json({
        availableDevices: devices.map((d) => ({
          id: d.id,
          name: d.name,
          type: d.type,
          is_active: d.is_active,
        })),
      });
    }

    const selectedDevice = devices.find((d) => d.id === deviceId);
    if (!selectedDevice) {
      return NextResponse.json({ error: "Selected device not found" }, { status: 404 });
    }

    const jwt = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    if (!jwt || typeof jwt.refreshToken !== "string") {
      return NextResponse.json(
        { error: "Sign in again to connect a playback device" },
        { status: 401 }
      );
    }
    const refreshToken = jwt.refreshToken;
    const expiresAt =
      jwt.accessToken === session.accessToken && typeof jwt.accessTokenExpires === "number"
        ? jwt.accessTokenExpires
        : 0;

    return await withSessionLock(sessionId, async () => {
      const targetSession = await store.get(sessionId);
      if (!targetSession) {
        return NextResponse.json({ error: "Session not found" }, { status: 404 });
      }
      if (!targetSession.djs.includes(userId)) {
        return NextResponse.json({ error: "Only DJs can initialize playback" }, { status: 403 });
      }

      targetSession.playbackOwner = {
        userId,
        accessToken: session.accessToken,
        refreshToken,
        expiresAt,
      };
      targetSession.nowPlaying = undefined;
      targetSession.deviceUpcoming = [];
      targetSession.activeDeviceId = selectedDevice.id;
      targetSession.activeDeviceName = selectedDevice.name;
      targetSession.activeDeviceType = selectedDevice.type;
      targetSession.updatedAt = Date.now();
      await store.set(sessionId, targetSession);
      invalidatePlaybackState(sessionId);
      ensurePlaybackMonitor(sessionId, store);

      return NextResponse.json({
        success: true,
        device: {
          id: selectedDevice.id,
          name: selectedDevice.name,
          type: selectedDevice.type,
        },
      });
    });
  } catch (error) {
    return playbackErrorResponse(error, "Playback Init");
  }
}
