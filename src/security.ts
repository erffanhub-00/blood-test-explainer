// Security helpers: response headers, rate limiting, and upload
// type/dimension sniffing. No new bindings: wrangler.toml has no
// KV/D1/Durable Object, so the limiter below is isolate-local.

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
};

/** Return a copy of `response` with the security headers set. */
export function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// ---------------------------------------------------------------------
// Rate limiting (B1)
//
// LIMITATION: this token bucket lives in module state, i.e. in ONE
// Worker isolate. Cloudflare runs many isolates across many locations,
// and an isolate can be recycled at any time, so the effective limit
// is (limit x live isolates) and resets unpredictably. It is a
// speed bump against a single scripted client, NOT a hard quota.
// The hard limit must be a Cloudflare Rate Limiting rule (and ideally
// Turnstile) on POST /api/analyze — see SECURITY.md. A KV/D1/Durable
// Object counter would also work but needs a new binding, which this
// project deliberately does not add for this fix.
// ---------------------------------------------------------------------

const WINDOW_MS = 10 * 60 * 1000;
/** Per-IP burst: 5 analyze requests per 10 minutes (each can cost up
 *  to 8 AI calls, so this bounds one client to ~40 calls/10 min). */
export const PER_IP_CAPACITY = 5;
/** Global per-isolate burst across all IPs. */
export const GLOBAL_CAPACITY = 30;
const MAX_TRACKED_IPS = 10_000;

interface Bucket {
  tokens: number;
  updatedAt: number;
}

const perIp = new Map<string, Bucket>();
let globalBucket: Bucket = { tokens: GLOBAL_CAPACITY, updatedAt: 0 };

function refilled(bucket: Bucket, capacity: number, now: number): number {
  const elapsed = Math.max(0, now - bucket.updatedAt);
  return Math.min(capacity, bucket.tokens + (elapsed / WINDOW_MS) * capacity);
}

function retryAfterSec(tokens: number, capacity: number): number {
  if (tokens >= 1) return 0;
  const msPerToken = WINDOW_MS / capacity;
  return Math.max(1, Math.ceil(((1 - tokens) * msPerToken) / 1000));
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
}

/** Consume one token from both the per-IP and the global bucket.
 *  Neither bucket is charged when the request is rejected. */
export function checkRateLimit(ip: string, now: number = Date.now()): RateLimitResult {
  if (perIp.size >= MAX_TRACKED_IPS && !perIp.has(ip)) {
    // Bound memory: drop buckets that have fully refilled (idle IPs).
    for (const [key, bucket] of perIp) {
      if (refilled(bucket, PER_IP_CAPACITY, now) >= PER_IP_CAPACITY) perIp.delete(key);
    }
    if (perIp.size >= MAX_TRACKED_IPS) {
      return { allowed: false, retryAfterSec: retryAfterSec(0, PER_IP_CAPACITY) };
    }
  }
  const ipBucket = perIp.get(ip) ?? { tokens: PER_IP_CAPACITY, updatedAt: now };
  const ipTokens = refilled(ipBucket, PER_IP_CAPACITY, now);
  const globalTokens = refilled(globalBucket, GLOBAL_CAPACITY, now);
  if (ipTokens < 1 || globalTokens < 1) {
    perIp.set(ip, { tokens: ipTokens, updatedAt: now });
    globalBucket = { tokens: globalTokens, updatedAt: now };
    return {
      allowed: false,
      retryAfterSec: Math.max(
        retryAfterSec(ipTokens, PER_IP_CAPACITY),
        retryAfterSec(globalTokens, GLOBAL_CAPACITY),
      ),
    };
  }
  perIp.set(ip, { tokens: ipTokens - 1, updatedAt: now });
  globalBucket = { tokens: globalTokens - 1, updatedAt: now };
  return { allowed: true, retryAfterSec: 0 };
}

/** Test-only: clear all limiter state. Not reachable over HTTP. */
export function resetRateLimitsForTests(): void {
  perIp.clear();
  globalBucket = { tokens: GLOBAL_CAPACITY, updatedAt: 0 };
}

// ---------------------------------------------------------------------
// Upload sniffing (B6): magic bytes + header-only dimensions, checked
// BEFORE any decoder (Jimp / unpdf / AI) touches the bytes.
// ---------------------------------------------------------------------

export type SniffedType = "pdf" | "jpeg" | "png" | "webp";

export const MAX_IMAGE_SIDE = 8000;
export const MAX_IMAGE_PIXELS = 40_000_000;

export function sniffFileType(bytes: Uint8Array): SniffedType | null {
  if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) {
    return "pdf"; // %PDF-
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // RIFF
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50 // WEBP
  ) {
    return "webp";
  }
  return null;
}

export interface ImageDimensions {
  width: number;
  height: number;
}

function pngDimensions(bytes: Uint8Array): ImageDimensions | null {
  // IHDR must be the first chunk: length(4) "IHDR" width(4 BE) height(4 BE).
  if (bytes.length < 24) return null;
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function jpegDimensions(bytes: Uint8Array): ImageDimensions | null {
  // Walk marker segments until a Start-Of-Frame marker carries the size.
  let i = 2; // skip SOI (FF D8)
  while (i + 1 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    let marker = bytes[i + 1];
    while (marker === 0xff && i + 2 < bytes.length) {
      i++;
      marker = bytes[i + 1];
    }
    // Standalone markers (TEM, RST0-7, SOI, EOI) have no length field.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      i += 2;
      continue;
    }
    if (i + 3 >= bytes.length) return null;
    const segmentLength = (bytes[i + 2] << 8) | bytes[i + 3];
    if (segmentLength < 2) return null;
    const isSof =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (i + 8 >= bytes.length) return null;
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      return { width, height };
    }
    if (marker === 0xda) return null; // SOS before SOF: malformed header
    i += 2 + segmentLength;
  }
  return null;
}

function webpDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 21) return null;
  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (chunk === "VP8X") {
    if (bytes.length < 30) return null;
    const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    return { width, height };
  }
  if (chunk === "VP8L") {
    if (bytes.length < 25 || bytes[20] !== 0x2f) return null;
    const bits =
      bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
  }
  if (chunk === "VP8 ") {
    // Lossy: 3-byte frame tag, 3-byte magic (9d 01 2a), then 14-bit dims.
    if (bytes.length < 30) return null;
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
    const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
    return { width, height };
  }
  return null;
}

/** Header-only dimensions (no decode). Null when unparseable. */
export function imageDimensions(bytes: Uint8Array, type: SniffedType): ImageDimensions | null {
  switch (type) {
    case "png":
      return pngDimensions(bytes);
    case "jpeg":
      return jpegDimensions(bytes);
    case "webp":
      return webpDimensions(bytes);
    default:
      return null;
  }
}

/** True when dimensions are present and within the pre-decode caps. */
export function dimensionsWithinCaps(dims: ImageDimensions | null): boolean {
  if (!dims) return false;
  const { width, height } = dims;
  if (width <= 0 || height <= 0) return false;
  if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) return false;
  return width * height <= MAX_IMAGE_PIXELS;
}
