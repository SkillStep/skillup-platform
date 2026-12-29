export const LANDING_BANNER_MAX_BYTES = 3 * 1_024 * 1_024;

export const LANDING_BANNER_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export type LandingBannerMime = (typeof LANDING_BANNER_MIME_TYPES)[number];

export type LandingBannerImage = Readonly<{
  mime: LandingBannerMime;
  width: number;
  height: number;
  bytes: Buffer;
}>;

function readUInt24LE(bytes: Buffer, offset: number): number {
  const first = bytes[offset] ?? 0;
  const second = bytes[offset + 1] ?? 0;
  const third = bytes[offset + 2] ?? 0;
  return first + (second << 8) + (third << 16);
}

function pngSize(bytes: Buffer): Readonly<{ width: number; height: number }> | null {
  if (bytes.length < 24) return null;
  if (bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function jpegSize(bytes: Buffer): Readonly<{ width: number; height: number }> | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === undefined) return null;
    const size = bytes.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
    }
    offset += 2 + size;
  }
  return null;
}

function webpSize(bytes: Buffer): Readonly<{ width: number; height: number }> | null {
  if (bytes.length < 30) return null;
  if (bytes.subarray(0, 4).toString("ascii") !== "RIFF") return null;
  if (bytes.subarray(8, 12).toString("ascii") !== "WEBP") return null;
  const chunk = bytes.subarray(12, 16).toString("ascii");
  if (chunk === "VP8X") {
    return { width: readUInt24LE(bytes, 24) + 1, height: readUInt24LE(bytes, 27) + 1 };
  }
  if (chunk === "VP8 " && bytes.length >= 30) {
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === "VP8L" && bytes.length >= 25) {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

export function detectLandingBannerMime(bytes: Buffer): LandingBannerMime | null {
  if (pngSize(bytes)) return "image/png";
  if (jpegSize(bytes)) return "image/jpeg";
  if (webpSize(bytes)) return "image/webp";
  return null;
}

export function parseLandingBannerImage(bytes: Buffer, declaredMime?: string): LandingBannerImage {
  if (bytes.length === 0) {
    throw Object.assign(new Error("Banner file is empty."), { statusCode: 400 });
  }
  if (bytes.length > LANDING_BANNER_MAX_BYTES) {
    throw Object.assign(new Error("Banner file must be 3 MB or smaller."), { statusCode: 400 });
  }
  const mime = detectLandingBannerMime(bytes);
  if (!mime) {
    throw Object.assign(new Error("Banner must be a PNG, JPG, or WebP image."), {
      statusCode: 400,
    });
  }
  if (declaredMime && declaredMime !== "application/octet-stream" && declaredMime !== mime) {
    throw Object.assign(new Error("Banner content type does not match the file."), {
      statusCode: 400,
    });
  }
  const size =
    mime === "image/png"
      ? pngSize(bytes)
      : mime === "image/jpeg"
        ? jpegSize(bytes)
        : webpSize(bytes);
  if (!size || size.width < 1 || size.height < 1) {
    throw Object.assign(new Error("Banner dimensions could not be read."), { statusCode: 400 });
  }
  return { mime, width: size.width, height: size.height, bytes };
}
