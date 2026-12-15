import type { Metadata } from "next";
import { ReviewScreen } from "@/components/screens/review";

export const metadata: Metadata = { title: "Review" };

// Rendered in the browser from the on-device database (see app/app/layout.tsx).
export const instant = false;

export default function Page() {
  return <ReviewScreen />;
}
