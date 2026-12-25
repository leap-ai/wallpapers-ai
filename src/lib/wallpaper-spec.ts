import type { GenerationRequest } from "@leap-ai/sdk";

export type SizeOption = "desktop" | "phone" | "ultrawide" | "phone-lock";
export type StyleOption = "photo" | "painted" | "anime" | "minimal" | "dark";
export type ScreenOption = "lock" | "home";
export type EngineOption = "nano-banana-3" | "flux-3.1-image";

export type AllowedWallpaperModel =
  | "google/nano-banana-3"
  | "black-forest-labs/flux-3.1-image"
  | "leap/phone-wallpaper@1";

export interface WallpaperInput {
  prompt: string;
  size: SizeOption;
  style: StyleOption;
  screen: ScreenOption;
  engine: EngineOption;
}

export interface BuiltWallpaperRequest {
  model: AllowedWallpaperModel;
  aspectRatio: "16:9" | "9:16" | "21:9";
  orientation: "desktop" | "phone";
  prompt: string;
  request: GenerationRequest;
}

export const ENGINE_META: Record<
  EngineOption,
  { id: "google/nano-banana-3" | "black-forest-labs/flux-3.1-image"; label: string; hint: string }
> = {
  "nano-banana-3": {
    id: "google/nano-banana-3",
    label: "Nano Banana 3",
    hint: "Flagship detail and composition",
  },
  "flux-3.1-image": {
    id: "black-forest-labs/flux-3.1-image",
    label: "FLUX 3.1 Image",
    hint: "Fast flagship image model",
  },
};

export const SIZE_META: Record<
  SizeOption,
  {
    label: string;
    ratio: "16:9" | "9:16" | "21:9";
    orientation: "desktop" | "phone";
    usesRecipe: boolean;
    hint: string;
  }
> = {
  desktop: {
    label: "Desktop (16:9)",
    ratio: "16:9",
    orientation: "desktop",
    usesRecipe: false,
    hint: "Laptop and monitor screens",
  },
  phone: {
    label: "Phone (9:16)",
    ratio: "9:16",
    orientation: "phone",
    usesRecipe: false,
    hint: "Vertical mobile wallpaper",
  },
  ultrawide: {
    label: "Ultrawide (21:9)",
    ratio: "21:9",
    orientation: "desktop",
    usesRecipe: false,
    hint: "Wide external monitors",
  },
  "phone-lock": {
    label: "Phone Lock Recipe",
    ratio: "9:16",
    orientation: "phone",
    usesRecipe: true,
    hint: "Leaves room for the lock screen clock",
  },
};

export const STYLE_META: Record<StyleOption, { label: string; promptSuffix: string }> = {
  photo: { label: "Photo", promptSuffix: "natural photography, crisp lighting, wallpaper composition, no text" },
  painted: { label: "Painted", promptSuffix: "visible oil brush strokes, painterly atmospheric wallpaper, no text" },
  anime: { label: "Anime sky", promptSuffix: "clean anime background illustration, luminous clouds, wallpaper, no text" },
  minimal: { label: "Minimal", promptSuffix: "minimalist clean composition, generous negative space, wallpaper, no text" },
  dark: { label: "Dark OLED", promptSuffix: "deep true-black shadows, subtle accent light, dark OLED wallpaper, no text" },
};

const VALID_SIZES = new Set<string>(Object.keys(SIZE_META));
const VALID_STYLES = new Set<string>(Object.keys(STYLE_META));
const VALID_SCREENS = new Set<string>(["lock", "home"]);
const VALID_ENGINES = new Set<string>(Object.keys(ENGINE_META));

export function validateWallpaperInput(raw: unknown): WallpaperInput {
  if (!raw || typeof raw !== "object") {
    throw new Error("Request body must be a JSON object.");
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.prompt !== "string") {
    throw new Error("Describe your wallpaper in a text prompt.");
  }

  // Strip control characters and collapse whitespace.
  const cleaned = obj.prompt
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length < 3) {
    throw new Error("Enter at least 3 characters for the wallpaper description.");
  }
  if (cleaned.length > 200) {
    throw new Error("Keep the wallpaper description at 200 characters or fewer.");
  }
  // leap/phone-wallpaper@1 rejects prompts made only of quote marks or whitespace.
  if (!/[^\s"“”„«»]/.test(cleaned)) {
    throw new Error("Enter words that describe the scene.");
  }

  const size = typeof obj.size === "string" && VALID_SIZES.has(obj.size) ? (obj.size as SizeOption) : null;
  if (!size) {
    throw new Error("Select a valid wallpaper size.");
  }

  const style =
    typeof obj.style === "string" && VALID_STYLES.has(obj.style) ? (obj.style as StyleOption) : "photo";
  const screen =
    typeof obj.screen === "string" && VALID_SCREENS.has(obj.screen) ? (obj.screen as ScreenOption) : "lock";
  const engine =
    typeof obj.engine === "string" && VALID_ENGINES.has(obj.engine)
      ? (obj.engine as EngineOption)
      : "nano-banana-3";

  return { prompt: cleaned, size, style, screen, engine };
}

export function buildWallpaperRequest(input: WallpaperInput): BuiltWallpaperRequest {
  const meta = SIZE_META[input.size];

  if (meta.usesRecipe) {
    return {
      model: "leap/phone-wallpaper@1",
      aspectRatio: "9:16",
      orientation: "phone",
      prompt: input.prompt,
      request: {
        model: "leap/phone-wallpaper@1",
        input: {
          idea: input.prompt,
          look: input.style,
          screen: input.screen,
          n: 1,
        },
      },
    };
  }

  const modelId = ENGINE_META[input.engine].id;
  const styledPrompt = `${input.prompt}, ${STYLE_META[input.style].promptSuffix}`;
  return {
    model: modelId,
    aspectRatio: meta.ratio,
    orientation: meta.orientation,
    prompt: input.prompt,
    request: {
      model: modelId,
      input: {
        prompt: styledPrompt,
        aspect_ratio: meta.ratio,
      },
    },
  };
}
