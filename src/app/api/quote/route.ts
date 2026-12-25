import { LeapError } from "@leap-ai/sdk";
import { NextRequest, NextResponse } from "next/server";
import {
  attachVisitorCookie,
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
import { getSigningSecret, signQuoteToken } from "@/lib/tokens";
import { buildWallpaperRequest, validateWallpaperInput } from "@/lib/wallpaper-spec";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!verifySameOrigin(req.headers)) {
    return NextResponse.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  }

  if (!hasServerApiKey()) {
    return NextResponse.json(
      {
        error: "Server LEAP_API_KEY is not configured. Browse the curated gallery or deploy with your own Leap API key.",
      },
      { status: 503 },
    );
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

  let built;
  try {
    const validated = validateWallpaperInput(body);
    built = buildWallpaperRequest(validated);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid wallpaper input." },
      { status: 400 },
    );
  }

  const session = resolveVisitorSession(req);
  const store = getLimitStore(config);
  const quota = await store.getStatus(session.keys, config);
  if (!quota.allowed) {
    return attachVisitorCookie(
      NextResponse.json(
        { error: quota.reason ?? "Daily generation limit reached.", remainingForVisitor: quota.remainingForVisitor },
        { status: 429 },
      ),
      session.cookieToSet,
    );
  }

  try {
    const leap = getServerLeapClient();
    const quote = await leap.quotes.create(built.request);
    const costUsd = Number(quote.cost_usd);
    if (!Number.isFinite(costUsd) || costUsd < 0) {
      return NextResponse.json({ error: "Leap returned an unreadable price quote." }, { status: 502 });
    }
    if (costUsd > config.maxSingleRunUsd) {
      return NextResponse.json(
        {
          error: `Quoted price ($${costUsd.toFixed(2)}) exceeds the server per-run limit ($${config.maxSingleRunUsd.toFixed(2)}).`,
        },
        { status: 400 },
      );
    }

    const { token, payload } = signQuoteToken(getSigningSecret(), {
      visitorHash: session.sessionHash,
      model: built.model,
      aspectRatio: built.aspectRatio,
      orientation: built.orientation,
      prompt: built.prompt,
      request: built.request,
      costUsd,
    });

    const res = NextResponse.json(
      {
        quoteToken: token,
        model: built.model,
        aspectRatio: built.aspectRatio,
        orientation: built.orientation,
        costUsd: costUsd.toFixed(2),
        expiresAt: new Date(payload.exp).toISOString(),
        remainingForVisitor: quota.remainingForVisitor,
      },
      { headers: { "cache-control": "no-store" } },
    );
    return attachVisitorCookie(res, session.cookieToSet);
  } catch (err) {
    if (err instanceof LeapError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status >= 400 && err.status < 500 ? err.status : 502 },
      );
    }
    return NextResponse.json({ error: "Could not get a price quote from Leap." }, { status: 502 });
  }
}
