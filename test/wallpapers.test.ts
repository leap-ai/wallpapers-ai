import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { Leap, LeapError, LeapGenerationError, LeapTimeoutError, type Generation } from "@leap-ai/sdk";
import { fetchSafeImage, normalizeDownloadFilename } from "../src/lib/download-service";
import { CURATED_WALLPAPERS, getCuratedWallpaper } from "../src/lib/gallery";
import { executeReservedGeneration, type LeapCreateClient, type LeapWaitClient } from "../src/lib/generate-service";
import { readJsonBodyBounded, verifySameOrigin } from "../src/lib/http-guards";
import {
  checkAccessToken,
  deriveVisitorKeys,
  extractClientIp,
  MemoryLimitStore,
  readSpendLimitConfig,
  UPSTASH_RESERVE_LUA,
  UpstashLimitStore,
  utcDayKey,
  validateDeploymentSpendGuard,
} from "../src/lib/limits";
import {
  isAllowedDownloadUrl,
  mintVisitorCookie,
  signDownloadToken,
  signQuoteToken,
  verifyDownloadToken,
  verifyQuoteToken,
  verifyVisitorCookie,
} from "../src/lib/tokens";
import { buildWallpaperRequest, validateWallpaperInput } from "../src/lib/wallpaper-spec";

const TEST_SECRET = "test-signing-secret-for-unit-tests-only";

test("validateWallpaperInput and buildWallpaperRequest enforce strict schemas and strip control chars", () => {
  const desktop = buildWallpaperRequest(
    validateWallpaperInput({
      prompt: "  Misty\tcedar\nforest at dawn  ",
      size: "desktop",
      style: "minimal",
    }),
  );
  assert.equal(desktop.model, "google/nano-banana-3");
  assert.equal(desktop.aspectRatio, "16:9");
  assert.equal(desktop.prompt, "Misty cedar forest at dawn");
  assert.equal((desktop.request.input as { aspect_ratio: string }).aspect_ratio, "16:9");

  const fluxDesktop = buildWallpaperRequest(
    validateWallpaperInput({
      prompt: "Misty cedar forest at dawn",
      size: "ultrawide",
      engine: "flux-3.1-image",
      style: "photo",
    }),
  );
  assert.equal(fluxDesktop.model, "black-forest-labs/flux-3.1-image");
  assert.equal(fluxDesktop.aspectRatio, "21:9");

  const phoneLock = buildWallpaperRequest(
    validateWallpaperInput({
      prompt: "A lighthouse in evening fog",
      size: "phone-lock",
      style: "dark",
      screen: "home",
    }),
  );
  assert.equal(phoneLock.model, "leap/phone-wallpaper@1");
  assert.deepEqual(phoneLock.request.input, {
    idea: "A lighthouse in evening fog",
    look: "dark",
    screen: "home",
    n: 1,
  });

  assert.throws(() => validateWallpaperInput({ prompt: "ab", size: "desktop" }), /at least 3/);
  assert.throws(() => validateWallpaperInput({ prompt: "a".repeat(201), size: "desktop" }), /200 characters/);
  assert.throws(() => validateWallpaperInput({ prompt: '"""', size: "phone-lock" }), /describe the scene/);
  assert.throws(() => validateWallpaperInput({ prompt: "Valid prompt", size: "4k-custom" }), /valid wallpaper size/);
});

test("deployment spend guard fails closed on Vercel without Redis/token and on half-configured Redis", () => {
  const localOk = validateDeploymentSpendGuard(readSpendLimitConfig({}));
  assert.equal(localOk.ok, true);

  const halfRedis = validateDeploymentSpendGuard(
    readSpendLimitConfig({ UPSTASH_REDIS_REST_URL: "https://redis.upstash.io" }),
  );
  assert.equal(halfRedis.ok, false);
  assert.match(halfRedis.reason ?? "", /Incomplete Upstash/);

  const vercelNoGuard = validateDeploymentSpendGuard(readSpendLimitConfig({ VERCEL: "1" }));
  assert.equal(vercelNoGuard.ok, false);
  assert.match(vercelNoGuard.reason ?? "", /Upstash Redis/);

  const vercelWithRedis = validateDeploymentSpendGuard(
    readSpendLimitConfig({
      VERCEL: "1",
      UPSTASH_REDIS_REST_URL: "https://redis.upstash.io",
      UPSTASH_REDIS_REST_TOKEN: "tok",
    }),
  );
  assert.equal(vercelWithRedis.ok, true);

  const vercelWithToken = validateDeploymentSpendGuard(
    readSpendLimitConfig({ VERCEL: "1", APP_ACCESS_TOKEN: "owner-secret" }),
  );
  assert.equal(vercelWithToken.ok, true);
});

test("verifySameOrigin blocks cross-site browser requests and readJsonBodyBounded aborts oversized streams early", async () => {
  assert.equal(
    verifySameOrigin(new Headers({ host: "wallpapers.example.com", origin: "https://wallpapers.example.com" })),
    true,
  );
  assert.equal(
    verifySameOrigin(new Headers({ host: "wallpapers.example.com", origin: "https://evil.example.com" })),
    false,
  );
  assert.equal(verifySameOrigin(new Headers({ origin: "https://evil.example.com" })), false);
  assert.equal(verifySameOrigin(new Headers({ host: "wallpapers.example.com" })), true);

  // Oversized chunked stream (no content-length) must cancel after exceeding 8 KB without reading remaining chunks.
  let chunksPulled = 0;
  const hugeStream = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      chunksPulled += 1;
      if (chunksPulled > 1000) {
        ctrl.close();
        return;
      }
      ctrl.enqueue(new Uint8Array(4096).fill(65));
    },
  });
  const req = new Request("http://127.0.0.1/api/quote", {
    method: "POST",
    body: hugeStream,
    duplex: "half",
  } as RequestInit);
  await assert.rejects(() => readJsonBodyBounded(req, 8192), /too large/);
  assert.ok(chunksPulled <= 4, `expected early stream abort, pulled ${chunksPulled} chunks`);

  const okReq = new Request("http://127.0.0.1/api/quote", {
    method: "POST",
    body: JSON.stringify({ prompt: "hello" }),
  });
  assert.deepEqual(await readJsonBodyBounded(okReq, 8192), { prompt: "hello" });
});

test("quote tokens bind visitor session, expire, and reject tampering", () => {
  const built = buildWallpaperRequest(validateWallpaperInput({ prompt: "Alpine lake", size: "desktop" }));
  const { token, payload } = signQuoteToken(
    TEST_SECRET,
    {
      visitorHash: "visitor_A",
      model: built.model,
      aspectRatio: built.aspectRatio,
      orientation: built.orientation,
      prompt: built.prompt,
      request: built.request,
      costUsd: 0.15,
    },
    60_000,
  );

  const verified = verifyQuoteToken(TEST_SECRET, token, "visitor_A", payload.exp - 1000);
  assert.equal(verified.nonce, payload.nonce);
  assert.equal(verified.costUsd, 0.15);

  assert.throws(() => verifyQuoteToken(TEST_SECRET, token, "visitor_B", payload.exp - 1000), /match this session/);
  assert.throws(() => verifyQuoteToken(TEST_SECRET, token, "visitor_A", payload.exp + 1), /expired/);
  assert.throws(() => verifyQuoteToken(TEST_SECRET, `${token}x`, "visitor_A", payload.exp - 1000), /Invalid price quote/);
});

test("download guard blocks SSRF, follows one verified redirect hop, rejects disallowed/double redirects, and matches PNG extension", async () => {
  assert.equal(isAllowedDownloadUrl("http://169.254.169.254/latest/meta-data/"), false);
  assert.equal(isAllowedDownloadUrl("https://169.254.169.254/latest/meta-data/"), false);
  assert.equal(isAllowedDownloadUrl("https://localhost:3000/secret"), false);
  assert.equal(isAllowedDownloadUrl("https://evil.example.com/image.jpg"), false);
  assert.equal(isAllowedDownloadUrl("https://user:pass@gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/a.jpg"), false);
  assert.equal(isAllowedDownloadUrl("https://gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/media/a.jpg"), true);

  const validUrl = CURATED_WALLPAPERS[0]!.url;
  const token = signDownloadToken(TEST_SECRET, validUrl, "my wallpaper?.jpg");
  const verified = verifyDownloadToken(TEST_SECRET, token);
  assert.ok(verified);
  assert.equal(verified.url, validUrl);
  assert.equal(verifyDownloadToken(TEST_SECRET, `${token}tampered`), null);
  assert.throws(() => signDownloadToken(TEST_SECRET, "https://evil.example.com/x.jpg", "x.jpg"), /not allowed/);

  assert.equal(normalizeDownloadFilename("custom-desktop.jpg", "image/png"), "custom-desktop.png");
  assert.equal(normalizeDownloadFilename("custom-desktop.jpg", "image/webp"), "custom-desktop.webp");

  // 1-hop redirect from Leap file URL -> allowed Vercel Blob URL succeeds
  const calls: string[] = [];
  const allowedRedirectFetch: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url === "https://api.tryleap.ai/v1/files/f1/download") {
      return new Response(null, {
        status: 302,
        headers: { location: "https://abc.public.blob.vercel-storage.com/out.png" },
      });
    }
    return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
      status: 200,
      headers: { "content-type": "image/png" },
    });
  };
  const okRes = await fetchSafeImage("https://api.tryleap.ai/v1/files/f1/download", {
    fetchImpl: allowedRedirectFetch,
  });
  assert.equal(okRes.contentType, "image/png");
  assert.equal(calls.length, 2);
  await okRes.stream.cancel();

  // Redirect to disallowed host is refused without contacting target
  let evilContacted = false;
  const evilRedirectFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("evil.example.com")) {
      evilContacted = true;
      return new Response("secret", { status: 200, headers: { "content-type": "image/jpeg" } });
    }
    return new Response(null, {
      status: 302,
      headers: { location: "https://evil.example.com/steal.jpg" },
    });
  };
  await assert.rejects(
    () => fetchSafeImage("https://api.tryleap.ai/v1/files/f1/download", { fetchImpl: evilRedirectFetch }),
    /Redirect target host is not allowed/,
  );
  assert.equal(evilContacted, false);

  // Second redirect hop is refused
  const doubleRedirectFetch: typeof fetch = async () =>
    new Response(null, {
      status: 302,
      headers: { location: "https://abc.public.blob.vercel-storage.com/hop2.jpg" },
    });
  await assert.rejects(
    () => fetchSafeImage("https://api.tryleap.ai/v1/files/f1/download", { fetchImpl: doubleRedirectFetch }),
    /Too many redirects/,
  );

  // Streaming byte cap rejects oversized streams even without content-length
  const oversizedStreamFetch: typeof fetch = async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(ctrl) {
          ctrl.enqueue(new Uint8Array(12));
          ctrl.enqueue(new Uint8Array(12));
          ctrl.close();
        },
      }),
      { status: 200, headers: { "content-type": "image/jpeg" } },
    );
  const capped = await fetchSafeImage("https://abc.public.blob.vercel-storage.com/big.jpg", {
    fetchImpl: oversizedStreamFetch,
    maxBytes: 16,
  });
  await assert.rejects(async () => {
    const reader = capped.stream.getReader();
    while (!(await reader.read()).done) {
      // consume until limit error
    }
  }, /maximum download size/);
});

test("executeReservedGeneration uses single-attempt real Leap SDK create, enforces one shared deadline, and never refunds 408/409/429/polling errors", async () => {
  const config = readSpendLimitConfig({
    MAX_GENERATIONS_PER_VISITOR_PER_DAY: "5",
    MAX_DAILY_SPEND_USD: "2.00",
    MAX_SINGLE_RUN_USD: "0.35",
  });
  const visitor = deriveVisitorKeys(TEST_SECRET, "203.0.113.5", "ck-gen-1");
  const built = buildWallpaperRequest(validateWallpaperInput({ prompt: "Ocean dusk", size: "desktop" }));

  function makeQuote(nonceSuffix: string, costUsd = 0.15) {
    return {
      ...signQuoteToken(TEST_SECRET, {
        visitorHash: "v",
        model: built.model,
        aspectRatio: built.aspectRatio,
        orientation: built.orientation,
        prompt: built.prompt,
        request: built.request,
        costUsd,
      }).payload,
      nonce: `nonce-${nonceSuffix}`,
    };
  }

  // 1. Real Leap SDK (maxRetries: 0): create returns 402 -> single attempt, REFUNDED
  const store1 = new MemoryLimitStore();
  let createCalls = 0;
  const leap402 = new Leap({
    apiKey: "test_key_local",
    maxRetries: 0,
    fetch: async () => {
      createCalls += 1;
      return new Response(
        JSON.stringify({ error: { type: "invalid_request_error", code: "top_up_required", message: "Top up" } }),
        { status: 402, headers: { "content-type": "application/json" } },
      );
    },
  });
  const r402 = await executeReservedGeneration({
    leapCreate: leap402,
    leapWait: leap402,
    store: store1,
    config,
    visitorKeys: visitor,
    quote: makeQuote("402"),
    signingSecret: TEST_SECRET,
  });
  assert.equal(r402.status, 402);
  assert.equal(createCalls, 1);
  assert.equal((await store1.getStatus(visitor, config)).remainingForVisitor, 5);

  // 2. Real Leap SDK (maxRetries: 0): 408, 409, 429, and network error on create -> single attempt each, NOT REFUNDED
  const storeAmbiguous = new MemoryLimitStore();
  for (const [label, responder] of [
    ["408", async () => new Response("{}", { status: 408, headers: { "content-type": "application/json" } })],
    ["409", async () => new Response("{}", { status: 409, headers: { "content-type": "application/json" } })],
    ["429", async () => new Response("{}", { status: 429, headers: { "content-type": "application/json" } })],
    ["net", async () => { throw new Error("socket reset"); }],
  ] as Array<[string, typeof fetch]>) {
    let attempts = 0;
    const client = new Leap({
      apiKey: "test_key_local",
      maxRetries: 0,
      fetch: async (u, i) => {
        attempts += 1;
        return responder(u, i);
      },
    });
    await executeReservedGeneration({
      leapCreate: client,
      leapWait: client,
      store: storeAmbiguous,
      config,
      visitorKeys: visitor,
      quote: makeQuote(`amb-${label}`),
      signingSecret: TEST_SECRET,
    });
    assert.equal(attempts, 1, `create(${label}) must not retry`);
  }
  assert.equal(
    (await storeAmbiguous.getStatus(visitor, config)).remainingForVisitor,
    1,
    "408/409/429/network errors during create must never refund quota",
  );

  // 3. Create returns queued, then wait throws 404 -> MUST NOT REFUND
  const store2 = new MemoryLimitStore();
  const queuedCreate: LeapCreateClient = {
    generations: {
      create: async () => ({ id: "gen_poll404", object: "generation", status: "queued", output: [] }) as unknown as Generation,
    },
  };
  const poll404Wait: LeapWaitClient = {
    generations: {
      wait: async () => {
        throw new LeapError({ status: 404, code: "not_found", message: "Transient poll 404" });
      },
    },
  };
  const rPoll404 = await executeReservedGeneration({
    leapCreate: queuedCreate,
    leapWait: poll404Wait,
    store: store2,
    config,
    visitorKeys: visitor,
    quote: makeQuote("poll404"),
    signingSecret: TEST_SECRET,
  });
  assert.equal(rPoll404.status, 502);
  assert.equal(rPoll404.body.generationId, "gen_poll404");
  assert.equal((await store2.getStatus(visitor, config)).remainingForVisitor, 4);

  // 4. Shared overall deadline: create takes 220ms out of 450ms total -> wait receives <= 250ms, returns 504 with generationId
  let observedWaitTimeoutMs = 0;
  const slowCreate: LeapCreateClient = {
    generations: {
      create: async () => {
        await new Promise((r) => setTimeout(r, 220));
        return { id: "gen_shared", object: "generation", status: "running", output: [] } as unknown as Generation;
      },
    },
  };
  const sharedWait: LeapWaitClient = {
    generations: {
      wait: async (id, opts) => {
        observedWaitTimeoutMs = opts?.timeoutMs ?? 999_999;
        throw new LeapTimeoutError(id, observedWaitTimeoutMs);
      },
    },
  };
  const rShared = await executeReservedGeneration({
    leapCreate: slowCreate,
    leapWait: sharedWait,
    store: store2,
    config,
    visitorKeys: visitor,
    quote: makeQuote("shared"),
    signingSecret: TEST_SECRET,
    overallTimeoutMs: 450,
  });
  assert.equal(rShared.status, 504);
  assert.equal(rShared.body.generationId, "gen_shared");
  assert.ok(observedWaitTimeoutMs > 0 && observedWaitTimeoutMs <= 260, `expected remaining budget <= 260ms, got ${observedWaitTimeoutMs}ms`);
  assert.equal((await store2.getStatus(visitor, config)).remainingForVisitor, 3);

  // 5. Create returns queued on Day 1 (23:59:59 UTC), wait fails with LeapGenerationError -> refunds Day 1 (NOT Day 2!)
  const store3 = new MemoryLimitStore();
  const day1End = Date.UTC(2026, 11, 25, 23, 59, 59);
  const day2Start = Date.UTC(2026, 11, 26, 0, 0, 5);
  await store3.reserve(visitor, "day2-existing", 0.30, config, day2Start);
  assert.equal((await store3.getStatus(visitor, config, day2Start)).dailySpendUsd, 0.30);

  const failWait: LeapWaitClient = {
    generations: {
      wait: async () => {
        throw new LeapGenerationError({
          id: "gen_fail",
          object: "generation",
          status: "failed",
          error: { code: "upstream_failed", message: "Upstream failed" },
        } as unknown as Generation);
      },
    },
  };
  const rFail = await executeReservedGeneration({
    leapCreate: queuedCreate,
    leapWait: failWait,
    store: store3,
    config,
    visitorKeys: visitor,
    quote: makeQuote("day1fail", 0.30),
    signingSecret: TEST_SECRET,
    nowMs: day1End,
  });
  assert.equal(rFail.status, 502);
  assert.equal((await store3.getStatus(visitor, config, day1End)).dailySpendUsd, 0);
  assert.equal(
    (await store3.getStatus(visitor, config, day2Start)).dailySpendUsd,
    0.30,
    "Day 1 refund must not wipe Day 2 spend",
  );
});

test("MemoryLimitStore enforces dual IP/cookie caps, replay protection, and global daily budget", async () => {
  const store = new MemoryLimitStore();
  const config = readSpendLimitConfig({
    MAX_GENERATIONS_PER_VISITOR_PER_DAY: "2",
    MAX_DAILY_SPEND_USD: "0.20",
    MAX_SINGLE_RUN_USD: "0.35",
  });
  const now = Date.UTC(2026, 11, 25, 12, 0, 0);
  const day = utcDayKey(now);

  const v1 = deriveVisitorKeys(TEST_SECRET, "203.0.113.10", "cookie-1");
  const v1NewCookie = deriveVisitorKeys(TEST_SECRET, "203.0.113.10", "cookie-2");
  const v2 = deriveVisitorKeys(TEST_SECRET, "203.0.113.20", "cookie-3");

  const r1 = await store.reserve(v1, "nonce-1", 0.06, config, now);
  assert.equal(r1.ok, true);
  assert.equal(r1.dayKey, day);

  const replay = await store.reserve(v1, "nonce-1", 0.06, config, now);
  assert.equal(replay.ok, false);
  assert.equal(replay.statusCode, 409);

  const r2 = await store.reserve(v1NewCookie, "nonce-2", 0.06, config, now);
  assert.equal(r2.ok, true);

  const v1ThirdCookie = deriveVisitorKeys(TEST_SECRET, "203.0.113.10", "cookie-fresh");
  const r3 = await store.reserve(v1ThirdCookie, "nonce-3", 0.06, config, now);
  assert.equal(r3.ok, false);
  assert.equal(r3.statusCode, 429);

  await store.refund(v1NewCookie, 0.06, day);
  assert.equal((await store.getStatus(v1, config, now)).remainingForVisitor, 1);

  assert.equal((await store.reserve(v2, "nonce-4", 0.12, config, now)).ok, true);
  assert.equal((await store.reserve(v2, "nonce-5", 0.06, config, now)).statusCode, 429);
  assert.equal((await store.reserve(v2, "nonce-6", 0.50, config, now)).statusCode, 400);
});

test("UpstashLimitStore sends atomic Lua EVAL with replay/visitor/budget guards and handles every rejection code", async () => {
  assert.match(UPSTASH_RESERVE_LUA, /EXISTS", nonceKey/);
  assert.match(UPSTASH_RESERVE_LUA, /currentCents \+ costCents > maxDailyCents/);

  let mode: "OK" | "REPLAY" | "VISITOR_LIMIT" | "DAILY_BUDGET" = "OK";
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown[];
    assert.equal(req.headers.authorization, "Bearer upstash-secret");

    if (body[0] === "MGET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ result: ["1", "0", "6"] }));
      return;
    }
    if (body[0] === "EVAL") {
      res.writeHead(200, { "content-type": "application/json" });
      const result = mode === "OK" ? [1, "OK", 2] : [0, mode, 0];
      res.end(JSON.stringify({ result }));
      return;
    }
    res.writeHead(400);
    res.end();
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  try {
    const store = new UpstashLimitStore(`http://127.0.0.1:${addr.port}`, "upstash-secret");
    const config = readSpendLimitConfig({ MAX_GENERATIONS_PER_VISITOR_PER_DAY: "3", MAX_DAILY_SPEND_USD: "1.00" });
    const visitor = deriveVisitorKeys(TEST_SECRET, "198.51.100.1", "ck-1");

    assert.equal((await store.getStatus(visitor, config)).remainingForVisitor, 2);
    assert.equal((await store.reserve(visitor, "n1", 0.15, config)).ok, true);

    mode = "REPLAY";
    assert.equal((await store.reserve(visitor, "n1", 0.15, config)).statusCode, 409);

    mode = "VISITOR_LIMIT";
    assert.equal((await store.reserve(visitor, "n2", 0.15, config)).statusCode, 429);

    mode = "DAILY_BUDGET";
    assert.equal((await store.reserve(visitor, "n3", 0.15, config)).statusCode, 429);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("IP extraction trusts x-vercel-forwarded-for ONLY on Vercel, visitor cookie verifies, and access token works", () => {
  const headers = new Headers({
    "x-real-ip": "198.51.100.9",
    "x-vercel-forwarded-for": "203.0.113.99",
    "x-access-token": "secret-pass",
  });
  assert.equal(extractClientIp(headers, true), "203.0.113.99");
  assert.equal(extractClientIp(headers, false), "198.51.100.9");

  const { visitorId, cookieValue } = mintVisitorCookie(TEST_SECRET);
  assert.equal(verifyVisitorCookie(TEST_SECRET, cookieValue), visitorId);
  assert.equal(verifyVisitorCookie(TEST_SECRET, `${visitorId}.bad`), null);

  const configWithToken = readSpendLimitConfig({ APP_ACCESS_TOKEN: "secret-pass" });
  assert.equal(checkAccessToken(configWithToken, headers), true);
  assert.equal(checkAccessToken(configWithToken, new Headers({ "x-access-token": "wrong" })), false);

  assert.equal(CURATED_WALLPAPERS.length, 10);
  assert.ok(getCuratedWallpaper("swiss-lake-morning"));
  assert.equal(getCuratedWallpaper("does-not-exist"), null);
});
