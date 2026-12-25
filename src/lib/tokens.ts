import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { GenerationRequest } from "@leap-ai/sdk";
import type { AllowedWallpaperModel } from "./wallpaper-spec";

export interface QuoteTokenPayload {
  v: 1;
  nonce: string;
  visitorHash: string;
  model: AllowedWallpaperModel;
  aspectRatio: "16:9" | "9:16" | "21:9";
  orientation: "desktop" | "phone";
  prompt: string;
  request: GenerationRequest;
  costUsd: number;
  exp: number;
}

export interface DownloadTokenPayload {
  v: 1;
  url: string;
  filename: string;
  exp: number;
}

const ALLOWED_DOWNLOAD_HOST_SUFFIXES = [
  ".public.blob.vercel-storage.com",
  ".blob.vercel-storage.com",
  ".tryleap.ai",
  ".r2.cloudflarestorage.com",
];

function deriveKey(baseSecret: string, purpose: string): Buffer {
  return createHmac("sha256", baseSecret).update(`wallpapers-ai:${purpose}`).digest();
}

function encodeBase64Url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

function decodeBase64Url(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

function signPayload(baseSecret: string, purpose: string, payload: unknown): string {
  const key = deriveKey(baseSecret, purpose);
  const body = encodeBase64Url(JSON.stringify(payload));
  const sig = createHmac("sha256", key).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function verifyPayload<T>(baseSecret: string, purpose: string, token: string): T | null {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
  const body = token.slice(0, dot);
  const providedSig = token.slice(dot + 1);
  if (!body || !providedSig) return null;

  const key = deriveKey(baseSecret, purpose);
  const expectedSig = createHmac("sha256", key).update(body).digest("base64url");
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    return JSON.parse(decodeBase64Url(body)) as T;
  } catch {
    return null;
  }
}

export function getSigningSecret(env: Record<string, string | undefined> = process.env): string {
  const secret = env.APP_SIGNING_SECRET?.trim() || env.LEAP_API_KEY?.trim();
  if (!secret) {
    throw new Error("APP_SIGNING_SECRET or LEAP_API_KEY must be set on the server.");
  }
  return secret;
}

export function hashIdentifier(baseSecret: string, purpose: string, value: string): string {
  return createHmac("sha256", deriveKey(baseSecret, purpose)).update(value).digest("hex").slice(0, 32);
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function mintVisitorCookie(baseSecret: string): { cookieValue: string; visitorId: string } {
  const visitorId = randomUUID();
  const sig = createHmac("sha256", deriveKey(baseSecret, "visitor-cookie"))
    .update(visitorId)
    .digest("base64url")
    .slice(0, 24);
  return { visitorId, cookieValue: `${visitorId}.${sig}` };
}

export function verifyVisitorCookie(baseSecret: string, cookieValue: string | undefined): string | null {
  if (!cookieValue) return null;
  const dot = cookieValue.indexOf(".");
  if (dot <= 0 || dot !== cookieValue.lastIndexOf(".")) return null;
  const visitorId = cookieValue.slice(0, dot);
  const providedSig = cookieValue.slice(dot + 1);
  if (!visitorId || !providedSig) return null;
  const expectedSig = createHmac("sha256", deriveKey(baseSecret, "visitor-cookie"))
    .update(visitorId)
    .digest("base64url")
    .slice(0, 24);
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return visitorId;
}

export function signQuoteToken(
  baseSecret: string,
  input: Omit<QuoteTokenPayload, "v" | "nonce" | "exp">,
  ttlMs = 5 * 60 * 1000,
): { token: string; payload: QuoteTokenPayload } {
  const payload: QuoteTokenPayload = {
    v: 1,
    nonce: randomUUID(),
    ...input,
    exp: Date.now() + ttlMs,
  };
  return { token: signPayload(baseSecret, "quote-v1", payload), payload };
}

export function verifyQuoteToken(
  baseSecret: string,
  token: string,
  expectedVisitorHash: string,
  nowMs = Date.now(),
): QuoteTokenPayload {
  const payload = verifyPayload<QuoteTokenPayload>(baseSecret, "quote-v1", token);
  if (!payload || payload.v !== 1 || typeof payload.nonce !== "string" || typeof payload.costUsd !== "number") {
    throw new Error("Invalid price quote token. Check the price again.");
  }
  if (payload.exp <= nowMs) {
    throw new Error("Price quote expired. Check the price again.");
  }
  if (payload.visitorHash !== expectedVisitorHash) {
    throw new Error("Quote does not match this session. Check the price again.");
  }
  if (!Number.isFinite(payload.costUsd) || payload.costUsd < 0) {
    throw new Error("Invalid quoted amount.");
  }
  return payload;
}

export function isAllowedDownloadUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":")) {
    return false;
  }
  return ALLOWED_DOWNLOAD_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export function signDownloadToken(
  baseSecret: string,
  url: string,
  filename: string,
  ttlMs = 24 * 60 * 60 * 1000,
): string {
  if (!isAllowedDownloadUrl(url)) {
    throw new Error("Output URL host is not allowed for proxied download.");
  }
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 80) || "leap-wallpaper.jpg";
  const payload: DownloadTokenPayload = {
    v: 1,
    url,
    filename: safeName,
    exp: Date.now() + ttlMs,
  };
  return signPayload(baseSecret, "download-v1", payload);
}

export function verifyDownloadToken(
  baseSecret: string,
  token: string,
  nowMs = Date.now(),
): DownloadTokenPayload | null {
  const payload = verifyPayload<DownloadTokenPayload>(baseSecret, "download-v1", token);
  if (!payload || payload.v !== 1 || payload.exp <= nowMs) return null;
  if (!isAllowedDownloadUrl(payload.url)) return null;
  return payload;
}
