"use client";

import dynamic from "next/dynamic";

// Leaflet and the saved demo state both need the browser.
const FieldMapScreen = dynamic(() => import("./FieldMapScreen"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center bg-[#101013]">
      <div
        className="h-9 w-9 rounded-full border-2 border-[#FF6633] border-t-transparent animate-spin"
        aria-label="Loading map"
      />
    </div>
  ),
});

export function FieldMapLoader() {
  return <FieldMapScreen />;
}
