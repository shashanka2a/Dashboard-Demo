import type { Metadata } from "next";
import localFont from "next/font/local";
import { FieldMapLoader } from "@/components/field-map/FieldMapLoader";
// Imported here because CSS inside the dynamically loaded screen can be dropped on client navigation.
import "leaflet/dist/leaflet.css";
import "@/components/field-map/field-map.css";

const geist = localFont({ src: "./geist.woff2", weight: "100 900", display: "swap" });

export const metadata: Metadata = {
  title: "Utility Vision | Tupelo Field Map",
};

export default function MapPage() {
  return (
    <main className={`${geist.className} h-dvh overflow-hidden`}>
      <FieldMapLoader />
    </main>
  );
}
