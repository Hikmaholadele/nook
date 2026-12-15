import type { Metadata } from "next";
import { Dashboard } from "@/components/screens/dashboard";

export const metadata: Metadata = { title: "Home" };

// Rendered in the browser from the on-device database (see app/app/layout.tsx).
export const instant = false;

export default function Page() {
  return <Dashboard />;
}
