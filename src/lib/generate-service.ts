import {
  LeapError,
  LeapGenerationError,
  LeapTimeoutError,
  type Generation,
  type GenerationRequest,
} from "@leap-ai/sdk";
import type { LimitStore, SpendLimitConfig, VisitorKeys } from "./limits";
import { isAllowedDownloadUrl, signDownloadToken, type QuoteTokenPayload } from "./tokens";

export interface LeapCreateClient {
  generations: {
    create(
      body: GenerationRequest,
      options?: { idempotencyKey?: string; waitSeconds?: number; timeoutMs?: number },
    ): Promise<Generation>;
  };
}

export interface LeapWaitClient {
  generations: {
    wait(id: string, options?: { timeoutMs?: number; throwOnFailure?: boolean }): Promise<Generation>;
  };
}

export interface GenerateExecutionResult {
  status: number;
  body: Record<string, unknown>;
}

/**
 * HTTP 4xx statuses from a single-attempt POST /v1/generations call that are guaranteed
 * rejected before any charge (explicitly excludes 408, 409, and 429).
 */
const DEFINITIVELY_UNCHARGED_CREATE_STATUSES = new Set([400, 401, 402, 403, 404, 422]);

const DEFAULT_OVERALL_TIMEOUT_MS = 100_000;
const MAX_CREATE_WAIT_SECONDS = 50;
const MAX_CREATE_TIMEOUT_MS = 65_000;

/**
 * Reserve spend/quota, run a single-attempt create and a deadline-bounded wait, and refund
 * ONLY on definitively uncharged failures (create rejection in DEFINITIVELY_UNCHARGED_CREATE_STATUSES,
 * or a final failed/canceled generation status). Never refunds on retries, 408/409/429/5xx,
 * network errors, or polling errors/timeouts after create has succeeded.
 */
export async function executeReservedGeneration(params: {
  leapCreate: LeapCreateClient;
  leapWait: LeapWaitClient;
  store: LimitStore;
  config: SpendLimitConfig;
  visitorKeys: VisitorKeys;
  quote: QuoteTokenPayload;
  signingSecret: string;
  nowMs?: number;
  overallTimeoutMs?: number;
  urlValidator?: (url: string) => boolean;
}): Promise<GenerateExecutionResult> {
  const { leapCreate, leapWait, store, config, visitorKeys, quote, signingSecret, nowMs } = params;
  const validateUrl = params.urlValidator ?? isAllowedDownloadUrl;
  const overallTimeoutMs = params.overallTimeoutMs ?? DEFAULT_OVERALL_TIMEOUT_MS;

  const reservation = await store.reserve(visitorKeys, quote.nonce, quote.costUsd, config, nowMs);
  if (!reservation.ok) {
    return {
      status: reservation.statusCode ?? 429,
      body: {
        error: reservation.reason ?? "Generation limit reached.",
        remainingForVisitor: reservation.remainingForVisitor,
      },
    };
  }

  const dayKey = reservation.dayKey ?? new Date(nowMs ?? Date.now()).toISOString().slice(0, 10);
  const deadline = Date.now() + overallTimeoutMs;
  const createTimeoutMs = Math.min(MAX_CREATE_TIMEOUT_MS, overallTimeoutMs);
  const createWaitSeconds =
    createTimeoutMs >= 2000
      ? Math.max(1, Math.min(MAX_CREATE_WAIT_SECONDS, Math.floor((createTimeoutMs - 1000) / 1000)))
      : undefined;

  // Step 1: Single-attempt create (caller supplies a maxRetries: 0 Leap client).
  let created: Generation;
  try {
    created = await leapCreate.generations.create(quote.request, {
      idempotencyKey: `wallpapers_${quote.nonce}`,
      ...(createWaitSeconds !== undefined ? { waitSeconds: createWaitSeconds } : {}),
      timeoutMs: createTimeoutMs,
    });
  } catch (err) {
    if (err instanceof LeapError && DEFINITIVELY_UNCHARGED_CREATE_STATUSES.has(err.status)) {
      await store.refund(visitorKeys, quote.costUsd, dayKey).catch(() => {});
      const message =
        err.code === "top_up_required"
          ? "The server Leap workspace needs paid credit before generating new wallpapers."
          : err.message;
      return { status: err.status, body: { error: message, code: err.code } };
    }
    // 408, 409, 429, 5xx, network errors, and timeouts during create are ambiguous: do not refund.
    const status = err instanceof LeapError && err.status === 429 ? 429 : 502;
    return {
      status,
      body: {
        error:
          err instanceof Error
            ? err.message
            : "Could not start wallpaper generation. Check your Leap dashboard before retrying.",
      },
    };
  }

  // Step 2: Wait for completion within the remaining overall deadline.
  let generation: Generation = created;
  if (created.status === "failed" || created.status === "canceled") {
    await store.refund(visitorKeys, quote.costUsd, dayKey).catch(() => {});
    const detail = created.error?.message ?? `Generation ended with status "${created.status}".`;
    return {
      status: 502,
      body: {
        error: `${detail} Failed runs on Leap cost $0 and your quota was restored.`,
        generationId: created.id,
      },
    };
  }

  if (created.status !== "succeeded") {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      return {
        status: 504,
        body: {
          error: "The wallpaper is taking longer than expected. Check your Leap dashboard before retrying.",
          generationId: created.id,
        },
      };
    }

    try {
      generation = await leapWait.generations.wait(created.id, {
        timeoutMs: remainingMs,
        throwOnFailure: true,
      });
    } catch (err) {
      if (err instanceof LeapGenerationError) {
        await store.refund(visitorKeys, quote.costUsd, dayKey).catch(() => {});
        return {
          status: 502,
          body: {
            error: `${err.message} Failed runs on Leap cost $0 and your quota was restored.`,
            generationId: err.generation.id,
          },
        };
      }
      if (err instanceof LeapTimeoutError) {
        return {
          status: 504,
          body: {
            error: "The wallpaper is taking longer than expected. Check your Leap dashboard before retrying.",
            generationId: err.generationId ?? created.id,
          },
        };
      }
      // Polling 401/404/429/5xx after create succeeded: run may still be billed, so do NOT refund.
      return {
        status: 502,
        body: {
          error:
            err instanceof Error
              ? err.message
              : "Lost contact while checking generation status. Check your Leap dashboard before retrying.",
          generationId: created.id,
        },
      };
    }
  }

  const first = generation.output[0];
  if (!first?.url || !validateUrl(first.url)) {
    return {
      status: 502,
      body: {
        error: "Leap finished without a valid image output URL.",
        generationId: generation.id,
      },
    };
  }

  const safeSlug = quote.prompt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  const filename = `leap-wallpaper-${safeSlug || "custom"}-${quote.orientation}.jpg`;
  const downloadToken = signDownloadToken(signingSecret, first.url, filename);

  return {
    status: 200,
    body: {
      id: generation.id,
      title: quote.prompt.slice(0, 56),
      prompt: quote.prompt,
      model: quote.model,
      aspectRatio: quote.aspectRatio,
      orientation: quote.orientation,
      costUsd: generation.usage?.cost_usd ?? quote.costUsd.toFixed(2),
      imageUrl: first.url,
      downloadUrl: `/api/download?token=${encodeURIComponent(downloadToken)}`,
      remainingForVisitor: reservation.remainingForVisitor,
    },
  };
}
