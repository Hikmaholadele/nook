/** Image formats and limits shared by the browser and the server. */

/** SVG is left out on purpose: it can carry scripts. */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

/** Largest stored image. Vercel functions accept bodies up to 4.5 MB. */
export const MAX_IMAGE_BYTES = 4_000_000;
/** Image storage per account on the server. */
export const MAX_ACCOUNT_IMAGE_BYTES = 50_000_000;
/** Images larger than this on their long edge, or in bytes, are scaled down or re-encoded. */
export const MAX_EDGE = 2_000;
export const RECOMPRESS_BYTES = 1_000_000;

export const IMAGE_EXTENSIONS: Record<ImageType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
};

/** Detects the format from the file's first bytes; names and declared types can lie. */
export function sniffImageType(bytes: Uint8Array): ImageType | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes[0] === 0x89 && ascii(1, 8) === "PNG\r\n\x1a\n") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && (ascii(8, 12) === "avif" || ascii(8, 12) === "avis")) return "image/avif";
  return null;
}

/** Scales a size down (never up) so its long edge is at most `max`. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export class ImageError extends Error {}

export interface PreparedImage {
  data: ArrayBuffer;
  type: ImageType;
  width: number;
  height: number;
}

/**
 * Checks a picked, pasted or dropped file and makes it small enough to store.
 * Browser only: decoding and scaling use the platform's image codecs.
 */
export async function prepareImage(file: Blob): Promise<PreparedImage> {
  const data = await file.arrayBuffer();
  const type = sniffImageType(new Uint8Array(data, 0, Math.min(16, data.byteLength)));
  if (!type) throw new ImageError("Only PNG, JPEG, GIF, WebP and AVIF images can be added.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([data], { type }));
  } catch {
    throw new ImageError("That image could not be read.");
  }
  try {
    const { width, height } = bitmap;
    const original = { data, type, width, height };
    const small = data.byteLength <= RECOMPRESS_BYTES && Math.max(width, height) <= MAX_EDGE;
    // Re-encoding would keep only the first frame of an animation.
    if (small || (type === "image/gif" && data.byteLength <= MAX_IMAGE_BYTES)) return original;

    const size = fitWithin(width, height, MAX_EDGE);
    const smaller = await encode(bitmap, size, type);
    if (smaller && smaller.data.byteLength < data.byteLength) return checkSize(smaller);
    return checkSize(original);
  } finally {
    bitmap.close();
  }
}

function checkSize(image: PreparedImage): PreparedImage {
  if (image.data.byteLength > MAX_IMAGE_BYTES) {
    throw new ImageError(`That image is too large (over ${MAX_IMAGE_BYTES / 1_000_000} MB).`);
  }
  return image;
}

async function encode(
  bitmap: ImageBitmap,
  size: { width: number; height: number },
  source: ImageType,
): Promise<PreparedImage | null> {
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  // Browsers that cannot write WebP fall back to PNG here, so photos use JPEG directly.
  const target = source === "image/jpeg" ? "image/jpeg" : "image/webp";
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, target, 0.85));
  if (!blob) return null;
  const data = await blob.arrayBuffer();
  const type = sniffImageType(new Uint8Array(data, 0, Math.min(16, data.byteLength)));
  return type && { data, type, ...size };
}
