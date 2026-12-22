import { NextResponse, type NextRequest } from "next/server";
import { MAX_IMAGE_BYTES, sniffImageType } from "@/lib/attachments/image";
import { isAttachmentId } from "@/lib/attachments/refs";
import { readFile, storeFile } from "@/server/attachments";
import { jsonError, requireUser, sameOrigin } from "@/server/http";

type Context = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Context) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const file = isAttachmentId(id) ? await readFile(auth.user.id, id) : null;
  if (!file) return jsonError(404, "Image not found");
  return new NextResponse(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.type,
      "Cache-Control": "private, no-store",
      // Opened directly, the file can load and run nothing.
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

export async function PUT(req: NextRequest, { params }: Context) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  if (!sameOrigin(req)) return jsonError(403, "Cross-origin request refused");
  const { id } = await params;
  if (!isAttachmentId(id)) return jsonError(400, "Invalid image id");
  const tooLarge = () => jsonError(413, `Images can be up to ${MAX_IMAGE_BYTES / 1_000_000} MB`);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES) return tooLarge();
  const data = new Uint8Array(await req.arrayBuffer());
  if (data.byteLength > MAX_IMAGE_BYTES) return tooLarge();
  // The stored type comes from the bytes, not from what the client claims.
  const type = sniffImageType(data);
  if (!type) return jsonError(415, "Expected a PNG, JPEG, GIF, WebP or AVIF image");
  const result = await storeFile(auth.user.id, id, type, data);
  if (result === "full") return jsonError(507, "Image storage is full. Remove unused images in Settings.");
  // Deleted on another device meanwhile: nothing to keep, and nothing to retry.
  return NextResponse.json({ stored: result === "stored" }, { headers: { "Cache-Control": "no-store" } });
}
