export type WallpaperOrientation = "desktop" | "phone";

export interface CuratedWallpaper {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly orientation: WallpaperOrientation;
  readonly aspectRatio: "16:9" | "3:2" | "9:16";
  readonly width: number;
  readonly height: number;
  readonly url: string;
  readonly filename: string;
}

/**
 * Curated wallpapers from Leap's cleared public gallery (no paid API calls required).
 */
export const CURATED_WALLPAPERS: readonly CuratedWallpaper[] = [
  {
    id: "swiss-lake-morning",
    title: "Swiss Alpine Lake",
    prompt: "A calm Swiss alpine lake with a wooden boathouse mirroring mountain peaks in morning light",
    orientation: "desktop",
    aspectRatio: "16:9",
    width: 1280,
    height: 720,
    url: "https://gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/media/drop/recipes-v2/travel-clip-06.still.38f6cd7c.jpg",
    filename: "leap-wallpaper-swiss-lake-desktop.jpg",
  },
  {
    id: "phone-lighthouse-dusk",
    title: "Lighthouse on Dark Rocks",
    prompt: "A lighthouse on dark coastal rocks in evening fog with one warm lantern window, lock screen composition",
    orientation: "phone",
    aspectRatio: "9:16",
    width: 589,
    height: 1280,
    url: "https://gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/media/drop/recipes-v2/phone-wallpaper-02.30b45b6a.jpg",
    filename: "leap-wallpaper-lighthouse-phone.jpg",
  },
  {
    id: "coastal-lighthouse-cloudy",
    title: "Basalt Cliff Lighthouse",
    prompt: "A weathered lighthouse on dark basalt cliffs overlooking misty ocean waves at dusk, 35mm film photography",
    orientation: "desktop",
    aspectRatio: "16:9",
    width: 1280,
    height: 731,
    url: "https://gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/media/compare/lighthouse-flux-1.1-pro.2859b0d1.jpg",
    filename: "leap-wallpaper-basalt-lighthouse-desktop.jpg",
  },
  {
    id: "phone-black-cat-window",
    title: "Cat on a Sunlit Sill",
    prompt: "A black cat resting on a quiet windowsill beside sheer curtains and a green fern",
    orientation: "phone",
    aspectRatio: "9:16",
    width: 589,
    height: 1280,
    url: "https://gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/media/drop/recipes-v2/phone-wallpaper-01.15a584c4.jpg",
    filename: "leap-wallpaper-cat-window-phone.jpg",
  },
  {
    id: "victorian-autumn-dusk",
    title: "Victorian House at Dusk",
    prompt: "A classic Victorian house surrounded by autumn trees with warm interior lights glowing at dusk",
    orientation: "desktop",
    aspectRatio: "16:9",
    width: 1280,
    height: 720,
    url: "https://gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/media/drop/recipes-v2/listing-video-01.still.bbb75dd0.jpg",
    filename: "leap-wallpaper-victorian-dusk-desktop.jpg",
  },
  {
    id: "seaside-ride-afternoon",
    title: "Seaside Ride Under Summer Clouds",
    prompt: "An anime cyclist riding along a sunlit seaside road under towering summer clouds",
    orientation: "desktop",
    aspectRatio: "3:2",
    width: 1280,
    height: 854,
    url: "https://gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/media/drop/recipes-v2/anime-01.c9d97162.jpg",
    filename: "leap-wallpaper-seaside-ride-desktop.jpg",
  },
  {
    id: "phone-terracotta-beagle",
    title: "Minimal Terracotta Beagle",
    prompt: "Minimalist illustrated beagle on warm flat terracotta paper texture with open room for the lock screen clock",
    orientation: "phone",
    aspectRatio: "9:16",
    width: 589,
    height: 1280,
    url: "https://gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/media/drop/recipes-v2/phone-wallpaper-03.243087ed.jpg",
    filename: "leap-wallpaper-terracotta-beagle-phone.jpg",
  },
  {
    id: "twilight-pool-evening",
    title: "Twilight Courtyard Pool",
    prompt: "A minimalist white stucco pool house with black-framed glass doors beside still water at sunset",
    orientation: "desktop",
    aspectRatio: "3:2",
    width: 1280,
    height: 850,
    url: "https://gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/media/drop/recipes-v2/twilight-listing-05.8aaa141e.jpg",
    filename: "leap-wallpaper-twilight-pool-desktop.jpg",
  },
  {
    id: "rainy-flower-shop-night",
    title: "Rainy Corner Flower Shop",
    prompt: "A pixel-art corner flower shop glowing warmly at night with wet reflective pavement and one figure under an umbrella",
    orientation: "desktop",
    aspectRatio: "16:9",
    width: 1200,
    height: 665,
    url: "https://gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/media/drop/recipes-v2/pixel-art-05.9adc87d8.jpg",
    filename: "leap-wallpaper-flower-shop-desktop.jpg",
  },
  {
    id: "phone-dark-botanical",
    title: "Midnight Minimal Botanical",
    prompt: "True-black OLED phone wallpaper with one quiet illuminated pale blossom at center",
    orientation: "phone",
    aspectRatio: "9:16",
    width: 589,
    height: 1280,
    url: "https://gpdiatw6a9ifgvnx.public.blob.vercel-storage.com/media/drop/recipes-v2/phone-wallpaper-05.2cbf53b6.jpg",
    filename: "leap-wallpaper-dark-botanical-phone.jpg",
  },
];

const GALLERY_BY_ID = new Map(CURATED_WALLPAPERS.map((item) => [item.id, item]));

export function getCuratedWallpaper(id: string): CuratedWallpaper | null {
  return GALLERY_BY_ID.get(id) ?? null;
}

export const PROMPT_IDEAS = [
  "Misty cedar forest in Japan at dawn, soft golden sunbeams, calm composition",
  "Minimalist desert dunes at twilight, deep cobalt sky, clean space for desktop icons",
  "Rainy Tokyo alley reflected in warm lantern puddles, 35mm film grain",
  "A quiet volcanic black-sand beach with silver ocean mist, dark OLED wallpaper",
] as const;
