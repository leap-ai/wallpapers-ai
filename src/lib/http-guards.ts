import { NextRequest, NextResponse } from "next/server";
import { deriveVisitorKeys, extractClientIp, type VisitorKeys } from "./limits";
import { getSigningSecret, hashIdentifier, mintVisitorCookie, verifyVisitorCookie } from "./tokens";

export const VISITOR_COOKIE_NAME = "wp_vid";

export interface VisitorSession {
  visitorId: string;
  cookieToSet: string | null;
  keys: VisitorKeys;
  sessionHash: string;
}

export function resolveVisitorSession(req: NextRequest): VisitorSession {
  const secret = getSigningSecret();
  const existingCookie = req.cookies.get(VISITOR_COOKIE_NAME)?.value;
  let visitorId = verifyVisitorCookie(secret, existingCookie);
  let cookieToSet: string | null = null;

  if (!visitorId) {
    const minted = mintVisitorCookie(secret);
    visitorId = minted.visitorId;
    cookieToSet = minted.cookieValue;
  }

  const ip = extractClientIp(req.headers);
  const keys = deriveVisitorKeys(secret, ip, visitorId);
  const sessionHash = hashIdentifier(secret, "session-v1", `${keys.ipHash}:${keys.cookieHash}`);
  return { visitorId, cookieToSet, keys, sessionHash };
}

export function attachVisitorCookie(res: NextResponse, cookieValue: string | null): NextResponse {
  if (cookieValue) {
    res.cookies.set({
      name: VISITOR_COOKIE_NAME,
      value: cookieValue,
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
  }
  return res;
}

/**
 * Verify that cross-site browser requests cannot trigger quote or generation routes.
 */
export function verifySameOrigin(headers: Headers): boolean {
  const origin = headers.get("origin");
  if (!origin) return true;
  const host = headers.get("x-forwarded-host") || headers.get("host");
  if (!host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Stream request bytes up to maxBytes and cancel immediately if exceeded.
 */
export async function readJsonBodyBounded(req: Request, maxBytes = 8192): Promise<unknown> {
  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error("Request body is too large.");
  }
  if (!req.body) {
    throw new Error("Request body is empty.");
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error("Request body is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(combined);
  return JSON.parse(text);
}
