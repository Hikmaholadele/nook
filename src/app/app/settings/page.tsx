import type { Metadata } from "next";
import { SettingsScreen } from "@/components/screens/settings";

export const metadata: Metadata = { title: "Settings" };

// Rendered in the browser from the on-device database (see app/app/layout.tsx).
export const instant = false;

export default function Page() {
  return <SettingsScreen />;
}
