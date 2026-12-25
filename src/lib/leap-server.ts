import { Leap } from "@leap-ai/sdk";
import type { AllowedWallpaperModel } from "./wallpaper-spec";

export type ModelPriceMap = Record<AllowedWallpaperModel, string>;

let cachedPublicPrices: {
  fetchedAt: number;
  prices: ModelPriceMap;
} | null = null;

const FALLBACK_PRICES: ModelPriceMap = {
  "google/nano-banana-3": "0.15",
  "black-forest-labs/flux-3.1-image": "0.06",
  "leap/phone-wallpaper@1": "0.30",
};

export function hasServerApiKey(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.LEAP_API_KEY?.trim());
}

export function getServerLeapClient(
  options: { maxRetries?: number; env?: Record<string, string | undefined> } = {},
): Leap {
  const env = options.env ?? process.env;
  const apiKey = env.LEAP_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("LEAP_API_KEY is not set on this server.");
  }
  return new Leap({
    apiKey,
    ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
    userAgent: "wallpapers-ai/2.0.0",
  });
}

export async function getPublicModelPrices(): Promise<ModelPriceMap> {
  if (cachedPublicPrices && Date.now() - cachedPublicPrices.fetchedAt < 5 * 60 * 1000) {
    return cachedPublicPrices.prices;
  }

  try {
    const publicLeap = new Leap({ apiKey: null, timeoutMs: 8_000, maxRetries: 0 });
    const [nb3, flux31, phone] = await Promise.all([
      publicLeap.publicModels.retrieve("google/nano-banana-3"),
      publicLeap.publicModels.retrieve("black-forest-labs/flux-3.1-image"),
      publicLeap.publicModels.retrieve("leap/phone-wallpaper@1"),
    ]);
    const prices: ModelPriceMap = {
      "google/nano-banana-3": nb3.pricing?.usd ?? FALLBACK_PRICES["google/nano-banana-3"],
      "black-forest-labs/flux-3.1-image": flux31.pricing?.usd ?? FALLBACK_PRICES["black-forest-labs/flux-3.1-image"],
      "leap/phone-wallpaper@1": phone.pricing?.usd ?? FALLBACK_PRICES["leap/phone-wallpaper@1"],
    };
    cachedPublicPrices = { fetchedAt: Date.now(), prices };
    return prices;
  } catch {
    return cachedPublicPrices?.prices ?? FALLBACK_PRICES;
  }
}
