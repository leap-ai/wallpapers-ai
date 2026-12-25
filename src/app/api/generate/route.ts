import { NextRequest, NextResponse } from "next/server";
import { executeReservedGeneration } from "@/lib/generate-service";
import {
  readJsonBodyBounded,
  resolveVisitorSession,
  verifySameOrigin,
} from "@/lib/http-guards";
import { getServerLeapClient, hasServerApiKey } from "@/lib/leap-server";
import {
  checkAccessToken,
  getLimitStore,
  readSpendLimitConfig,
  validateDeploymentSpendGuard,
} from "@/lib/limits";
import { getSigningSecret, verifyQuoteToken } from "@/lib/tokens";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  if (!verifySameOrigin(req.headers)) {
    return NextResponse.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  }

  if (!hasServerApiKey()) {
    return NextResponse.json({ error: "Server LEAP_API_KEY is not configured." }, { status: 503 });
  }

  const config = readSpendLimitConfig();
  const deployGuard = validateDeploymentSpendGuard(config);
  if (!deployGuard.ok) {
    return NextResponse.json({ error: deployGuard.reason }, { status: 503 });
  }

  if (!checkAccessToken(config, req.headers)) {
    return NextResponse.json({ error: "A valid access token is required on this deployment." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await readJsonBodyBounded(req);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid JSON request body." },
      { status: 400 },
    );
  }

  const quoteToken =
    body && typeof body === "object" && typeof (body as { quoteToken?: unknown }).quoteToken === "string"
      ? (body as { quoteToken: string }).quoteToken
      : null;

  if (!quoteToken) {
    return NextResponse.json(
      { error: "Missing quoteToken. Check the price first before starting generation." },
      { status: 400 },
    );
  }

  const session = resolveVisitorSession(req);
  if (session.cookieToSet) {
    return NextResponse.json(
      { error: "Session cookie is required to match your price quote. Check the price again." },
      { status: 400 },
    );
  }

  const secret = getSigningSecret();
  let quote;
  try {
    quote = verifyQuoteToken(secret, quoteToken, session.sessionHash);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid quote token." },
      { status: 400 },
    );
  }

  const result = await executeReservedGeneration({
    leapCreate: getServerLeapClient({ maxRetries: 0 }),
    leapWait: getServerLeapClient(),
    store: getLimitStore(config),
    config,
    visitorKeys: session.keys,
    quote,
    signingSecret: secret,
  });

  return NextResponse.json(result.body, {
    status: result.status,
    headers: { "cache-control": "no-store" },
  });
}
