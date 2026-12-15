import { NextResponse, type NextRequest } from "next/server";
import { syncRequestSchema } from "@/lib/sync/schemas";
import { readJson, requireUser } from "@/server/http";
import { syncForUser } from "@/server/sync";

export async function POST(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await readJson(req, syncRequestSchema);
  if (!body.ok) return body.response;
  const result = await syncForUser(auth.user.id, body.data);
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}
