import type { Metadata } from "next";
import { NotesScreen } from "@/components/screens/notes";

export const metadata: Metadata = { title: "Notes" };

// Rendered in the browser from the on-device database (see app/app/layout.tsx).
export const instant = false;

export default function Page() {
  return <NotesScreen />;
}
