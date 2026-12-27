"use client";

import { useState } from "react";
import { signOut, useSession } from "next-auth/react";

export const SPOTIFY_APPS_URL = "https://www.spotify.com/account/apps/";

type DisconnectStatus = "idle" | "working" | "done";

function errorMessage(data: unknown): string {
  if (typeof data === "object" && data !== null && "error" in data && typeof data.error === "string") {
    return data.error;
  }
  return "Disconnect failed. Try again.";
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

  async function disconnect() {
    if (!window.confirm("Delete your blendroom data and sign out?")) return;

    setStatus("working");
    setError(null);
    try {
      const response = await fetch("/api/account/disconnect", { method: "POST" });
      if (!response.ok) {
        throw new Error(errorMessage(await response.json().catch(() => null)));
      }
      await signOut({ redirect: false });
      setStatus("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Disconnect failed. Try again.");
      setStatus("idle");
    }
  }

  if (status === "done") {
    return (
      <p role="status" className="text-green-400">
        Your blendroom data is deleted and you are signed out. To remove blendroom&apos;s access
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
