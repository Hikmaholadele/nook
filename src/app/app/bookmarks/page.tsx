import type { Metadata } from "next";
import { BookmarksScreen } from "@/components/screens/bookmarks";

export const metadata: Metadata = { title: "Saved" };

// Rendered in the browser from the on-device database (see app/app/layout.tsx).
export const instant = false;

export default function Page() {
  return <BookmarksScreen />;
}
