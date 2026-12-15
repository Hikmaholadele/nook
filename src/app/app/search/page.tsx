import type { Metadata } from "next";
import { SearchScreen } from "@/components/screens/search";

export const metadata: Metadata = { title: "Search" };

// Rendered in the browser from the on-device database (see app/app/layout.tsx).
export const instant = false;

export default function Page() {
  return <SearchScreen />;
}
