import { NextRequest } from "next/server";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET, PUT } from "@/app/api/attachments/[id]/route";
import { ACCOUNT_HEADER } from "@/lib/account";
import { MAX_IMAGE_BYTES, type PreparedImage } from "@/lib/attachments/image";
import { addAttachments } from "@/lib/attachments/store";
import { syncFiles, type FileTransport } from "@/lib/attachments/transfer";
import { NookDB } from "@/lib/local/db";
import { remove } from "@/lib/local/repo";
import { syncOnce, type Transport } from "@/lib/sync/client";
import { syncRequestSchema } from "@/lib/sync/schemas";
import { readFile, storeFile } from "./attachments";
import { SESSION_COOKIE, signSession } from "./auth/session";
import { createUser } from "./auth/users";
import { resetDbForTests } from "./db/client";
import { syncForUser } from "./sync";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (...rest: number[]) => new Uint8Array([...PNG, ...rest]);
const image = (...rest: number[]): PreparedImage => ({ data: png(...rest).buffer, type: "image/png", width: 2, height: 2 });

let alice: string;
let bob: string;
let cookies: Record<string, string>;

beforeAll(async () => {
  resetDbForTests();
  alice = (await createUser({ email: "alice@example.com", name: "Alice", password: "correct horse" })).id;
  bob = (await createUser({ email: "bob@example.com", name: "Bob", password: "battery staple" })).id;
  cookies = {
    [alice]: `${SESSION_COOKIE}=${await signSession({ userId: alice, version: 1 })}`,
    [bob]: `${SESSION_COOKIE}=${await signSession({ userId: bob, version: 1 })}`,
  };
}, 60_000);

function call(method: "GET" | "PUT", id: string, user: string | null, body?: Uint8Array, headers: Record<string, string> = {}) {
  const req = new NextRequest(`http://nook.test/api/attachments/${encodeURIComponent(id)}`, {
    method,
    headers: { host: "nook.test", ...(user ? { cookie: cookies[user] } : {}), ...headers },
    body: body as BodyInit | undefined,
  });
  return (method === "GET" ? GET : PUT)(req, { params: Promise.resolve({ id }) });
}

describe("image endpoint", () => {
  it("stores an image and returns the same bytes to its owner only", async () => {
    const id = crypto.randomUUID();
    expect((await call("PUT", id, alice, png(0, 255, 128))).status).toBe(200);
    const res = await call("GET", id, alice);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([...png(0, 255, 128)]);

    expect((await call("GET", id, bob)).status).toBe(404);
    expect((await call("GET", id, null)).status).toBe(401);
  });

  it("keeps accounts apart even when they use the same id", async () => {
    const id = crypto.randomUUID();
    await call("PUT", id, alice, png(1));
    await call("PUT", id, bob, png(2));
    expect((await readFile(alice, id))?.data.at(-1)).toBe(1);
    expect((await readFile(bob, id))?.data.at(-1)).toBe(2);
  });

  it("refuses a tab that is still open on another account", async () => {
    const id = crypto.randomUUID();
    const as = (account: string) => ({ [ACCOUNT_HEADER]: account });
    expect((await call("PUT", id, bob, png(1), as(alice))).status).toBe(401);
    expect(await readFile(bob, id)).toBeNull();
    expect((await call("PUT", id, bob, png(1), as(bob))).status).toBe(200);
    expect((await call("GET", id, bob, undefined, as(alice))).status).toBe(401);
    expect((await call("GET", id, bob, undefined, as(bob))).status).toBe(200);
  });

  it("goes by the bytes, whatever type the client claims", async () => {
    const id = crypto.randomUUID();
    const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>");
    expect((await call("PUT", id, alice, svg, { "content-type": "image/png" })).status).toBe(415);
    expect((await call("GET", id, alice)).status).toBe(404);
  });

  it("refuses signed-out, cross-origin, badly named and oversized uploads", async () => {
    const id = crypto.randomUUID();
    expect((await call("PUT", id, null, png())).status).toBe(401);
    expect((await call("PUT", id, alice, png(), { origin: "https://evil.example" })).status).toBe(403);
    expect((await call("PUT", "../etc", alice, png())).status).toBe(400);
    const huge = new Uint8Array(MAX_IMAGE_BYTES + 1);
    huge.set(PNG);
    expect((await call("PUT", id, alice, huge)).status).toBe(413);
  });

  it("never changes a stored file", async () => {
    const id = crypto.randomUUID();
    await call("PUT", id, alice, png(1));
    expect((await call("PUT", id, alice, png(9))).status).toBe(200);
    expect((await readFile(alice, id))?.data.at(-1)).toBe(1);
  });

  it("enforces the storage limit per account, allowing retries of stored files", async () => {
    const user = (await createUser({ email: "full@example.com", name: "Full", password: "password123" })).id;
    const first = crypto.randomUUID();
    expect(await storeFile(user, first, "image/png", png(1, 2), 15)).toBe("stored");
    expect(await storeFile(user, crypto.randomUUID(), "image/png", png(), 15)).toBe("full");
    expect(await storeFile(user, first, "image/png", png(1, 2), 15)).toBe("stored");
  });
});

describe("image sync between devices", () => {
  let refuse: string | null = null;
  const records: Transport = async (body) => {
    const parsed = syncRequestSchema.parse(JSON.parse(JSON.stringify(body)));
    return JSON.parse(JSON.stringify(await syncForUser(alice, parsed)));
  };
  const files: FileTransport = {
    async upload(id, _type, data) {
      if (refuse) return { ok: false, error: refuse };
      return { ok: (await call("PUT", id, alice, new Uint8Array(data))).ok as true };
    },
    async download(id) {
      const res = await call("GET", id, alice);
      return res.ok ? res.arrayBuffer() : null;
    },
  };
  const sync = async (db: NookDB) => {
    await syncOnce(db, records);
    return syncFiles(db, files);
  };
  const device = () => new NookDB(`files-${Math.random()}`);

  beforeEach(() => {
    refuse = null;
  });

  it("copies images to another device", async () => {
    const laptop = device();
    const phone = device();
    const [a] = await addAttachments(laptop, [{ name: "a.png", image: image(7) }]);
    expect(await sync(laptop)).toMatchObject({ uploaded: 1, error: null });
    await sync(phone);
    const copy = await phone.files.get(a.id);
    expect([...new Uint8Array(copy!.data)]).toEqual([...png(7)]);
    expect(copy!.uploaded).toBe(1);
    expect(await phone.attachments.get(a.id)).toEqual(await laptop.attachments.get(a.id));
    expect(await sync(laptop)).toMatchObject({ uploaded: 0, downloaded: 0 });
  });

  it("keeps a refused upload queued and picks it up later, on both devices", async () => {
    const laptop = device();
    const phone = device();
    const [a] = await addAttachments(laptop, [{ name: "a.png", image: image(8) }]);
    refuse = "Image storage is full.";
    expect(await sync(laptop)).toMatchObject({ uploaded: 0, error: "Image storage is full." });
    await sync(phone); // knows about the image, but the file is not there yet
    expect(await phone.attachments.get(a.id)).toBeDefined();
    expect(await phone.files.get(a.id)).toBeUndefined();

    refuse = null;
    expect(await sync(laptop)).toMatchObject({ uploaded: 1, error: null });
    await sync(phone);
    expect(await phone.files.get(a.id)).toBeDefined();
  });

  it("deletes the file everywhere, and an upload that arrives late does not bring it back", async () => {
    const laptop = device();
    const phone = device();
    const [a] = await addAttachments(laptop, [{ name: "a.png", image: image(9) }]);
    await sync(laptop);
    await sync(phone);
    await remove(phone, "attachments", [a.id]);
    await sync(phone);
    expect(await readFile(alice, a.id)).toBeNull();
    expect(await phone.files.get(a.id)).toBeUndefined();
    await sync(laptop);
    expect(await laptop.files.get(a.id)).toBeUndefined();

    expect(await storeFile(alice, a.id, "image/png", png(9))).toBe("deleted");
    expect(await readFile(alice, a.id)).toBeNull();
  });
});
