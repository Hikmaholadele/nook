import type { Metadata } from "next";
import { StudyScreen } from "@/components/screens/study";

export const metadata: Metadata = { title: "Study" };

// Rendered in the browser from the on-device database (see app/app/layout.tsx).
export const instant = false;

export default function Page() {
  return <StudyScreen />;
}
