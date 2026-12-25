import { NextRequest, NextResponse } from "next/server";
import { attachVisitorCookie, resolveVisitorSession } from "@/lib/http-guards";
import { getPublicModelPrices, hasServerApiKey } from "@/lib/leap-server";
import {
  getLimitStore,
  readSpendLimitConfig,
  validateDeploymentSpendGuard,
} from "@/lib/limits";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const config = readSpendLimitConfig();
  const keyConfigured = hasServerApiKey();
  const prices = await getPublicModelPrices();
  const deployGuard = validateDeploymentSpendGuard(config);

  if (!keyConfigured || !deployGuard.ok) {
    return NextResponse.json(
      {
        generationEnabled: false,
        requiresAccessToken: Boolean(config.accessToken),
        hasRedis: Boolean(config.upstashUrl && config.upstashToken),
        maxPerVisitorPerDay: config.maxPerVisitorPerDay,
        remainingForVisitor: 0,
        maxDailySpendUsd: config.maxDailySpendUsd,
        quotaReason: !deployGuard.ok ? deployGuard.reason ?? null : null,
        prices,
      },
      { headers: { "cache-control": "no-store" } },
    );
  }

  const session = resolveVisitorSession(req);
  const store = getLimitStore(config);
  try {
    const quota = await store.getStatus(session.keys, config);
    const res = NextResponse.json(
      {
        generationEnabled: config.maxPerVisitorPerDay > 0 && config.maxDailySpendUsd > 0,
        requiresAccessToken: Boolean(config.accessToken),
        hasRedis: Boolean(config.upstashUrl && config.upstashToken),
        maxPerVisitorPerDay: config.maxPerVisitorPerDay,
        remainingForVisitor: quota.remainingForVisitor,
        maxDailySpendUsd: config.maxDailySpendUsd,
        quotaReason: quota.allowed ? null : quota.reason ?? null,
        prices,
      },
      { headers: { "cache-control": "no-store" } },
    );
    return attachVisitorCookie(res, session.cookieToSet);
  } catch {
    return NextResponse.json(
      {
        generationEnabled: false,
        requiresAccessToken: Boolean(config.accessToken),
        hasRedis: Boolean(config.upstashUrl && config.upstashToken),
        maxPerVisitorPerDay: config.maxPerVisitorPerDay,
        remainingForVisitor: 0,
        maxDailySpendUsd: config.maxDailySpendUsd,
        quotaReason: "Spend limit store is temporarily unavailable.",
        prices,
      },
      { headers: { "cache-control": "no-store" } },
    );
  }
}
