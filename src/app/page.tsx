import { WallpaperStudio } from "@/components/WallpaperStudio";
import { CURATED_WALLPAPERS } from "@/lib/gallery";
import { getPublicModelPrices, hasServerApiKey } from "@/lib/leap-server";
import { readSpendLimitConfig, validateDeploymentSpendGuard } from "@/lib/limits";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const config = readSpendLimitConfig();
  const keyConfigured = hasServerApiKey();
  const deployGuard = validateDeploymentSpendGuard(config);
  const prices = await getPublicModelPrices();

  return (
    <WallpaperStudio
      curated={[...CURATED_WALLPAPERS]}
      initialConfig={{
        generationEnabled:
          keyConfigured &&
          deployGuard.ok &&
          config.maxPerVisitorPerDay > 0 &&
          config.maxDailySpendUsd > 0,
        keyConfigured,
        disabledReason: !keyConfigured
          ? null
          : !deployGuard.ok
            ? deployGuard.reason ?? null
            : config.maxPerVisitorPerDay <= 0 || config.maxDailySpendUsd <= 0
              ? "Generation is turned off by the server spend cap."
              : null,
        requiresAccessToken: Boolean(config.accessToken),
        maxPerVisitorPerDay: config.maxPerVisitorPerDay,
        maxDailySpendUsd: config.maxDailySpendUsd,
        prices,
      }}
    />
  );
}
