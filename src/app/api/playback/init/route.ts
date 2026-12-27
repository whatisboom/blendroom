import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { getToken } from "next-auth/jwt";
import { authOptions } from "@/auth";
import { getStore } from "@/lib/session";
import { SessionService } from "@/lib/services/session.service";
import { SpotifyService } from "@/lib/services/spotify.service";
import { invalidatePlaybackState } from "@/lib/playback/state";
import { z } from "zod";

const initSchema = z.object({
  sessionId: z.string().min(1),
  deviceId: z.string().min(1).optional(),
});

/**
 * POST /api/playback/init
 * Initialize playback for a session (host/DJ only); the DJ who picks the device becomes the account every playback call uses
 * - If deviceId is provided: sets the active device for the session
 * - If deviceId is not provided: returns list of available devices
 */
export async function POST(req: NextRequest) {
  try {
    // Check authentication
    const session = await getServerSession(authOptions);
    if (!session || !session.accessToken) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    // Parse and validate request body
    const body = await req.json();
    const validation = initSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { error: "Invalid request body", details: validation.error.errors },
        { status: 400 }
      );
    }

    const { sessionId, deviceId } = validation.data;

    // Get session
    const store = getStore();
    const sessionService = new SessionService(store, session.accessToken);
    const targetSession = await sessionService.getSession(sessionId);

    if (!targetSession) {
      return NextResponse.json(
        { error: "Session not found" },
        { status: 404 }
      );
    }

    // Check if user is DJ
    if (!sessionService.isDJ(targetSession, session.user.id)) {
      return NextResponse.json(
        { error: "Only DJs can initialize playback" },
        { status: 403 }
      );
    }

    const spotifyService = new SpotifyService(session.accessToken);

    // Get available devices
    const devices = await spotifyService.getDevices();

    if (devices.length === 0) {
      return NextResponse.json(
        { error: "No active Spotify devices found. Please open Spotify on a device first." },
        { status: 400 }
      );
    }

    // If no deviceId provided, return list of available devices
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

    // Find the selected device
    const selectedDevice = devices.find((d) => d.id === deviceId);

    if (!selectedDevice) {
      return NextResponse.json(
        { error: "Selected device not found" },
        { status: 404 }
      );
    }

    const jwt = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    if (!jwt || typeof jwt.refreshToken !== "string") {
      return NextResponse.json(
        { error: "Sign in again to connect a playback device" },
        { status: 401 }
      );
    }

    const expiresAt =
      jwt.accessToken === session.accessToken && typeof jwt.accessTokenExpires === "number"
        ? jwt.accessTokenExpires
        : 0;
    targetSession.playbackOwner = {
      userId: session.user.id,
      accessToken: session.accessToken,
      refreshToken: jwt.refreshToken,
      expiresAt,
    };
    targetSession.nowPlaying = undefined;
    targetSession.activeDeviceId = selectedDevice.id;
    targetSession.activeDeviceName = selectedDevice.name;
    targetSession.activeDeviceType = selectedDevice.type;
    await store.set(sessionId, targetSession);
    invalidatePlaybackState(sessionId);

    return NextResponse.json({
      success: true,
      device: {
        id: selectedDevice.id,
        name: selectedDevice.name,
        type: selectedDevice.type,
      },
    });
  } catch (error) {
    console.error("Error initializing playback:", error);

    if (error instanceof Error) {
      return NextResponse.json(
        { error: error.message },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
