"use client";

import { useEffect, useRef, useState } from "react";
import { signOut, useSession } from "next-auth/react";
import { SPOTIFY_APPS_URL } from "@/lib/constants";

const DISCONNECT_FAILED = "Disconnect failed. Try again.";
const SIGN_OUT_FAILED = "Your data is deleted, but signing out failed. Try again.";
const SIGN_IN_AGAIN = "Sign in again to disconnect.";

type DisconnectStatus = "idle" | "working" | "done";

function errorMessage(data: unknown): string {
  if (typeof data === "object" && data !== null && "error" in data && typeof data.error === "string") {
    return data.error;
  }
  return DISCONNECT_FAILED;
}

function SpotifyAppsLink() {
  return (
    <a href={SPOTIFY_APPS_URL} target="_blank" rel="noopener noreferrer" className="underline hover:text-white">
      your Spotify apps page
    </a>
  );
}

export function DisconnectButton() {
  const { status: authStatus } = useSession();
  const [status, setStatus] = useState<DisconnectStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const doneRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (status === "done") doneRef.current?.focus();
  }, [status]);

  function fail(message: string) {
    setError(message);
    setStatus("idle");
  }

  async function disconnect() {
    if (!window.confirm("Delete your blendroom data and sign out?")) return;

    setStatus("working");
    setError(null);

    let response: Response;
    try {
      response = await fetch("/api/account/disconnect", { method: "POST" });
    } catch {
      fail(DISCONNECT_FAILED);
      return;
    }
    // The auth middleware redirects an expired sign-in, and fetch follows it to a 200 login page
    if (response.redirected || response.status === 401) {
      fail(SIGN_IN_AGAIN);
      return;
    }
    if (!response.ok) {
      fail(errorMessage(await response.json().catch(() => null)));
      return;
    }

    try {
      await signOut({ redirect: false });
    } catch {
      fail(SIGN_OUT_FAILED);
      return;
    }
    setStatus("done");
  }

  if (status === "done") {
    return (
      <p ref={doneRef} role="status" tabIndex={-1} className="text-green-400">
        Your blendroom data is deleted and you are signed out. Tracks you added to a queue as DJ keep
        your Spotify user ID until their session expires. To remove blendroom&apos;s access
        completely, open <SpotifyAppsLink />.
      </p>
    );
  }

  if (authStatus === "loading") return null;

  if (authStatus === "unauthenticated") {
    return (
      <p className="text-gray-400">
        Sign in to delete your blendroom data here. You can remove blendroom&apos;s access to your
        Spotify account any time from <SpotifyAppsLink />.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={disconnect}
        disabled={status === "working"}
        className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 font-medium"
      >
        {status === "working" ? "Disconnecting..." : "Disconnect and delete my data"}
      </button>
      {error && (
        <p role="alert" className="text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
