"use client";

export interface TasteConsentProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** Opt-in, unchecked by default: Spotify requires explicit consent before using top items */
export function TasteConsent({ checked, onChange }: TasteConsentProps) {
  return (
    <label className="flex items-start gap-3 border border-gray-700 rounded-lg p-4 cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 w-4 h-4 accent-green-500"
      />
      <span className="text-sm">
        <span className="font-medium block mb-1">
          Use my top tracks and artists to shape the queue
        </span>
        <span className="text-gray-400">
          Blendroom reads your Spotify top tracks and artists when you join and
          keeps them only while you are in this session. They are deleted when
          you leave, when the session ends, or after 24 hours without activity,
          and other guests never see them.
          Without this you can still listen, vote and suggest tracks.
        </span>
      </span>
    </label>
  );
}
