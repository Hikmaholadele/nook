import { NextResponse, type NextRequest } from "next/server";
import { userFromCookies } from "@/server/auth/users";

export async function GET(req: NextRequest) {
  const user = await userFromCookies(req.cookies);
  return NextResponse.json({ user }, { headers: { "Cache-Control": "no-store" } });
}
