import type { Metadata } from "next";
import { DeckScreen } from "@/components/screens/deck";

export const metadata: Metadata = { title: "Deck" };

// Rendered in the browser from the on-device database (see app/app/layout.tsx).
export const instant = false;

export default function Page() {
  return <DeckScreen />;
}
