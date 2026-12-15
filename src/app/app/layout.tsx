import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppFrame } from "@/components/app-frame";

export const metadata: Metadata = { title: { default: "Nook", template: "%s · Nook" } };

// The signed-in app is local-first: pages read from IndexedDB in the browser and
// render once the session and on-device database are open, so there is no
// server-rendered content to validate for instant navigation.
export const instant = false;

export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppFrame>{children}</AppFrame>;
}
