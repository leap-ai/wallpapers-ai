# Wallpapers AI

Open-source Next.js wallpaper studio powered by the [Leap API](https://www.tryleap.ai/developers?utm_source=github&utm_medium=referral&utm_campaign=wallpapers_ai&utm_content=readme_hero) and [`@leap-ai/sdk`](https://github.com/leap-ai/leap-js).

Describe a wallpaper, choose **Nano Banana 3** (`google/nano-banana-3`), **FLUX 3.1 Image** (`black-forest-labs/flux-3.1-image`), or the **Phone Lock Recipe** (`leap/phone-wallpaper@1`), pick phone (`9:16`), desktop (`16:9`), or ultrawide (`21:9`), check the exact dollar price first, generate, and download. Without an API key, the app runs in **Gallery mode** with 10 curated Leap wallpapers and live public pricing.

<p>
  <img src="https://gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/media/drop/recipes-v2/travel-clip-06.still.38f6cd7c.jpg" width="49%" alt="Swiss alpine lake desktop wallpaper generated on Leap" />
  <img src="https://gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/media/compare/lighthouse-flux-1.1-pro.2859b0d1.jpg" width="49%" alt="Basalt cliff lighthouse desktop wallpaper generated on Leap" />
</p>

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fleap-ai%2Fwallpapers-ai&env=LEAP_API_KEY,UPSTASH_REDIS_REST_URL,UPSTASH_REDIS_REST_TOKEN,MAX_DAILY_SPEND_USD,MAX_GENERATIONS_PER_VISITOR_PER_DAY&envDescription=Set%20LEAP_API_KEY%20from%20app.tryleap.ai%2Fgo%2Fapi%20plus%20Upstash%20Redis%20credentials%20for%20shared%20daily%20spend%20caps%20on%20Vercel%20(or%20set%20APP_ACCESS_TOKEN%20for%20a%20private%20deploy).&envLink=https%3A%2F%2Fapp.tryleap.ai%2Fgo%2Fapi)

## Generate a wallpaper with `@leap-ai/sdk`

```ts
import { Leap } from "@leap-ai/sdk";

const leap = new Leap(); // reads process.env.LEAP_API_KEY on the server

// 1. Check the exact price before spending credit (free)
const quote = await leap.quotes.create({
  model: "google/nano-banana-3",
  input: { prompt: "A misty cedar forest at dawn", aspect_ratio: "16:9" },
});
console.log("Price (USD):", quote.cost_usd);

// 2. Generate and wait for the result (or switch to black-forest-labs/flux-3.1-image for $0.06 runs)
const run = await leap.generations.run({
  model: "google/nano-banana-3",
  input: { prompt: "A misty cedar forest at dawn", aspect_ratio: "16:9" },
});
console.log(run.output[0]?.url);
```

## Run locally in 3 commands

Requires Node.js 20 or later. No API key is needed to browse and download the curated Leap gallery.

```sh
git clone https://github.com/leap-ai/wallpapers-ai.git
cd wallpapers-ai
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

To enable live custom wallpaper generation locally:

1. Create a Leap API key at [app.tryleap.ai/go/api](https://app.tryleap.ai/go/api?utm_source=github&utm_medium=referral&utm_campaign=wallpapers_ai&utm_content=readme_key) (API keys require paid credit on your workspace; failed runs cost `$0`).
2. Copy `.env.example` to `.env.local` and set `LEAP_API_KEY=leap_...`.
3. Restart `npm run dev`.

## Built-in spend and key safety

- **Server-only key:** `LEAP_API_KEY` stays in server route handlers (`src/app/api/*`) and is never exposed to browsers.
- **Quote before spend:** `POST /api/quote` reads the live price from Leap and returns a 5-minute, single-use, visitor-bound HMAC quote token. `POST /api/generate` verifies that token before starting a run.
- **Per-visitor and global daily caps:** Defaults limit each visitor to `3` wallpapers per UTC day (`MAX_GENERATIONS_PER_VISITOR_PER_DAY=3`), total daily site spend to `$1.00` (`MAX_DAILY_SPEND_USD=1.00`), and any single run to `$0.35` (`MAX_SINGLE_RUN_USD=0.35`).
- **Fail-closed serverless protection:** On Vercel, live generation stays off until you configure **Upstash Redis** (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`) for shared atomic caps across serverless instances, or set `APP_ACCESS_TOKEN` for a private deployment. In-memory limits apply only to single-instance local or self-hosted servers.
- **No background spending:** There is no automatic hourly cron job. Every paid run requires an explicit confirmation after seeing the price.
- **Safe downloads:** `GET /api/download` serves only curated gallery IDs or server-signed tokens pointing to Leap storage hosts, allows at most one verified HTTPS redirect hop, validates image content type, and streams with a 25 MB limit.

## Scripts

```sh
npm run dev        # start Next.js development server
npm run check      # typecheck + unit tests + production build
npm test           # run validation, token, spend-cap, redirect, and refund tests
```

## History and credits

Wallpapers AI was originally created in 2023 by Claudio Fuentes and Ibrahim Ahmed. That original 2023 code is preserved under the [`legacy-2023`](https://github.com/leap-ai/wallpapers-ai/tree/legacy-2023) git tag. This 2026 rewrite rebuilds the app cleanly on Next.js 15, Tailwind CSS 4, and [`@leap-ai/sdk`](https://github.com/leap-ai/leap-js).

## Links

- [Leap TypeScript SDK (`@leap-ai/sdk`)](https://github.com/leap-ai/leap-js) · [Leap Python SDK (`leap-ai`)](https://github.com/leap-ai/leap-python)
- [Leap CLI (`@leap-ai/cli`)](https://github.com/leap-ai/cli) · [Homebrew tap](https://github.com/leap-ai/homebrew-tap)
- [Leap Agent Skills (Claude Code, Codex, Cursor)](https://github.com/leap-ai/skills)
- [App Templates (Next.js studio starter)](https://github.com/leap-ai/app-templates) · [Ambience (Chrome MV3 extension)](https://github.com/leap-ai/ambience)
- [Leap (tryleap.ai)](https://www.tryleap.ai?utm_source=github&utm_medium=referral&utm_campaign=wallpapers_ai&utm_content=readme_home) · [Leap API quickstart](https://www.tryleap.ai/docs/quickstart?utm_source=github&utm_medium=referral&utm_campaign=wallpapers_ai&utm_content=readme_docs)
- [All Leap GitHub examples](https://www.tryleap.ai/docs/examples/github?utm_source=github&utm_medium=referral&utm_campaign=wallpapers_ai&utm_content=readme_examples)
- [Security policy](SECURITY.md) · [MIT License](LICENSE)
