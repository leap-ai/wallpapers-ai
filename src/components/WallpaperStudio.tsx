"use client";

import {
  Check,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  Monitor,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";
import { useState } from "react";
import { PROMPT_IDEAS, type CuratedWallpaper } from "@/lib/gallery";
import {
  ENGINE_META,
  SIZE_META,
  STYLE_META,
  type AllowedWallpaperModel,
  type EngineOption,
  type ScreenOption,
  type SizeOption,
  type StyleOption,
} from "@/lib/wallpaper-spec";

interface InitialConfig {
  generationEnabled: boolean;
  keyConfigured: boolean;
  disabledReason: string | null;
  requiresAccessToken: boolean;
  maxPerVisitorPerDay: number;
  maxDailySpendUsd: number;
  prices: Record<AllowedWallpaperModel, string>;
}

interface GalleryItem {
  id: string;
  title: string;
  prompt: string;
  orientation: "desktop" | "phone";
  aspectRatio: string;
  imageUrl: string;
  downloadUrl: string;
  isCustom?: boolean;
  model?: string;
  costUsd?: string;
}

interface PendingQuote {
  quoteToken: string;
  model: string;
  aspectRatio: string;
  costUsd: string;
  expiresAt: string;
  remainingForVisitor: number;
}

type FilterTab = "all" | "desktop" | "phone" | "custom";

export function WallpaperStudio({
  curated,
  initialConfig,
}: {
  curated: CuratedWallpaper[];
  initialConfig: InitialConfig;
}) {
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState<SizeOption>("desktop");
  const [engine, setEngine] = useState<EngineOption>("nano-banana-3");
  const [style, setStyle] = useState<StyleOption>("photo");
  const [screen, setScreen] = useState<ScreenOption>("lock");
  const [accessToken, setAccessToken] = useState("");

  const [pendingQuote, setPendingQuote] = useState<PendingQuote | null>(null);
  const [busy, setBusy] = useState<"quote" | "generate" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(
    initialConfig.generationEnabled ? initialConfig.maxPerVisitorPerDay : null,
  );

  const [customItems, setCustomItems] = useState<GalleryItem[]>([]);
  const [filter, setFilter] = useState<FilterTab>("all");
  const [selected, setSelected] = useState<GalleryItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const allItems: GalleryItem[] = [
    ...customItems,
    ...curated.map((item) => ({
      id: item.id,
      title: item.title,
      prompt: item.prompt,
      orientation: item.orientation,
      aspectRatio: item.aspectRatio,
      imageUrl: item.url,
      downloadUrl: `/api/download?galleryId=${encodeURIComponent(item.id)}`,
    })),
  ];

  const visibleItems = allItems.filter((item) => {
    if (filter === "all") return true;
    if (filter === "custom") return Boolean(item.isCustom);
    return item.orientation === filter;
  });

  const activeModel: AllowedWallpaperModel = SIZE_META[size].usesRecipe
    ? "leap/phone-wallpaper@1"
    : ENGINE_META[engine].id;
  const catalogPrice = initialConfig.prices[activeModel];

  function clearQuoteOnInputChange() {
    if (pendingQuote) setPendingQuote(null);
    if (error) setError(null);
  }

  async function handleCheckPrice(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setPendingQuote(null);

    const trimmed = prompt.trim();
    if (trimmed.length < 3) {
      setError("Describe the wallpaper in at least 3 characters.");
      return;
    }

    if (!initialConfig.generationEnabled) {
      setError(
        initialConfig.disabledReason ??
          `Gallery mode is active. Live catalog price for ${activeModel} is $${catalogPrice} USD. Set LEAP_API_KEY on the server to generate new wallpapers.`,
      );
      return;
    }

    setBusy("quote");
    try {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (accessToken.trim()) headers["x-access-token"] = accessToken.trim();

      const res = await fetch("/api/quote", {
        method: "POST",
        headers,
        body: JSON.stringify({ prompt: trimmed, size, style, screen, engine }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (typeof data.remainingForVisitor === "number") {
          setRemaining(data.remainingForVisitor);
        }
        setError(data.error ?? "Could not check the price.");
        return;
      }
      setPendingQuote(data as PendingQuote);
      if (typeof data.remainingForVisitor === "number") {
        setRemaining(data.remainingForVisitor);
      }
    } catch {
      setError("Network error while checking the price.");
    } finally {
      setBusy(null);
    }
  }

  async function handleGenerate() {
    if (!pendingQuote) return;
    setError(null);
    setBusy("generate");
    try {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (accessToken.trim()) headers["x-access-token"] = accessToken.trim();

      const res = await fetch("/api/generate", {
        method: "POST",
        headers,
        body: JSON.stringify({ quoteToken: pendingQuote.quoteToken }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (typeof data.remainingForVisitor === "number") {
          setRemaining(data.remainingForVisitor);
        }
        setError(data.error ?? "Wallpaper generation failed.");
        setPendingQuote(null);
        return;
      }

      const created: GalleryItem = {
        id: data.id,
        title: data.title,
        prompt: data.prompt,
        orientation: data.orientation,
        aspectRatio: data.aspectRatio,
        imageUrl: data.imageUrl,
        downloadUrl: data.downloadUrl,
        isCustom: true,
        model: data.model,
        costUsd: data.costUsd,
      };
      setCustomItems((prev) => [created, ...prev]);
      setSelected(created);
      setPendingQuote(null);
      if (typeof data.remainingForVisitor === "number") {
        setRemaining(data.remainingForVisitor);
      }
    } catch {
      setError("Network error while generating your wallpaper.");
    } finally {
      setBusy(null);
    }
  }

  async function handleCopyPrompt(item: GalleryItem) {
    try {
      await navigator.clipboard.writeText(item.prompt);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failure in restricted contexts
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-neutral-200 pb-6 dark:border-neutral-800">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight">Wallpapers AI</h1>
            <span className="rounded-full border border-neutral-300 px-2.5 py-0.5 text-xs font-medium text-neutral-700 dark:border-neutral-700 dark:text-neutral-300">
              {initialConfig.generationEnabled ? "Live Leap API" : "Gallery mode"}
            </span>
          </div>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
            Describe a wallpaper for phone or desktop. Check the exact price first, then generate with{" "}
            <a
              className="underline decoration-neutral-400 underline-offset-4 hover:text-neutral-950 dark:hover:text-neutral-50"
              href="https://github.com/leap-ai/leap-js"
              rel="noreferrer"
              target="_blank"
            >
              @leap-ai/sdk
            </a>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-800 transition hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
            href="https://app.tryleap.ai/go/api?utm_source=github&utm_medium=referral&utm_campaign=wallpapers_ai&utm_content=header_key"
            rel="noreferrer"
            target="_blank"
          >
            <KeyRound className="h-3.5 w-3.5" />
            Get a Leap API key
          </a>
          <a
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-800 transition hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
            href="https://github.com/leap-ai/wallpapers-ai"
            rel="noreferrer"
            target="_blank"
          >
            GitHub
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </header>

      {/* Composer */}
      <section className="mb-10 rounded-2xl border border-neutral-200 bg-white p-5 shadow-xs dark:border-neutral-800 dark:bg-neutral-900/70 sm:p-6">
        <form onSubmit={handleCheckPrice} className="space-y-5">
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <label className="text-sm font-medium" htmlFor="wallpaper-prompt">
                Describe your wallpaper
              </label>
              <span className="text-xs text-neutral-500">
                {prompt.length}/200
              </span>
            </div>
            <textarea
              id="wallpaper-prompt"
              rows={2}
              maxLength={200}
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                clearQuoteOnInputChange();
              }}
              placeholder="A misty cedar forest in Japan at dawn, soft golden sunbeams, calm space for icons"
              className="w-full rounded-xl border border-neutral-300 bg-neutral-50 px-3.5 py-2.5 text-sm outline-none transition focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:focus:border-neutral-200"
            />
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {PROMPT_IDEAS.map((idea) => (
                <button
                  key={idea}
                  type="button"
                  onClick={() => {
                    setPrompt(idea);
                    clearQuoteOnInputChange();
                  }}
                  className="rounded-full border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-left text-xs text-neutral-600 transition hover:border-neutral-400 hover:text-neutral-950 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-400 dark:hover:border-neutral-600 dark:hover:text-neutral-100"
                >
                  {idea.slice(0, 48)}...
                </button>
              ))}
            </div>
          </div>

          {/* Size & style controls */}
          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <span className="mb-2 block text-xs font-medium uppercase tracking-wide text-neutral-500">
                Screen size
              </span>
              <div className="grid grid-cols-2 gap-2">
                {(Object.keys(SIZE_META) as SizeOption[]).map((key) => {
                  const meta = SIZE_META[key];
                  const active = size === key;
                  const price = meta.usesRecipe
                    ? initialConfig.prices["leap/phone-wallpaper@1"]
                    : initialConfig.prices[ENGINE_META[engine].id];
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setSize(key);
                        clearQuoteOnInputChange();
                      }}
                      className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                        active
                          ? "border-neutral-950 bg-neutral-950 text-white dark:border-white dark:bg-white dark:text-neutral-950"
                          : "border-neutral-200 bg-neutral-50 text-neutral-800 hover:border-neutral-400 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-200"
                      }`}
                    >
                      <div className="flex items-center justify-between font-medium">
                        <span className="inline-flex items-center gap-1.5">
                          {meta.orientation === "phone" ? (
                            <Smartphone className="h-3.5 w-3.5" />
                          ) : (
                            <Monitor className="h-3.5 w-3.5" />
                          )}
                          {meta.label}
                        </span>
                        <span className="opacity-75">${price}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] opacity-75">{meta.hint}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-4">
              {!SIZE_META[size].usesRecipe && (
                <div>
                  <span className="mb-2 block text-xs font-medium uppercase tracking-wide text-neutral-500">
                    Model
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(Object.keys(ENGINE_META) as EngineOption[]).map((key) => {
                      const meta = ENGINE_META[key];
                      const active = engine === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => {
                            setEngine(key);
                            clearQuoteOnInputChange();
                          }}
                          className={`rounded-lg border px-3 py-1.5 text-left text-xs transition ${
                            active
                              ? "border-neutral-950 bg-neutral-950 text-white dark:border-white dark:bg-white dark:text-neutral-950"
                              : "border-neutral-200 bg-neutral-50 text-neutral-700 hover:border-neutral-400 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300"
                          }`}
                        >
                          <div className="flex items-center justify-between font-medium">
                            <span>{meta.label}</span>
                            <span className="opacity-75">${initialConfig.prices[meta.id]}</span>
                          </div>
                          <p className="mt-0.5 text-[11px] opacity-75">{meta.hint}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <span className="mb-2 block text-xs font-medium uppercase tracking-wide text-neutral-500">
                  Visual look
                </span>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(STYLE_META) as StyleOption[]).map((key) => {
                    const active = style === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setStyle(key);
                          clearQuoteOnInputChange();
                        }}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                          active
                            ? "border-neutral-950 bg-neutral-950 text-white dark:border-white dark:bg-white dark:text-neutral-950"
                            : "border-neutral-200 bg-neutral-50 text-neutral-700 hover:border-neutral-400 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300"
                        }`}
                      >
                        {STYLE_META[key].label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {size === "phone-lock" && (
                <div>
                  <span className="mb-2 block text-xs font-medium uppercase tracking-wide text-neutral-500">
                    Phone layout
                  </span>
                  <div className="flex gap-2">
                    {(["lock", "home"] as ScreenOption[]).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          setScreen(opt);
                          clearQuoteOnInputChange();
                        }}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                          screen === opt
                            ? "border-neutral-950 bg-neutral-950 text-white dark:border-white dark:bg-white dark:text-neutral-950"
                            : "border-neutral-200 bg-neutral-50 text-neutral-700 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300"
                        }`}
                      >
                        {opt === "lock" ? "Lock screen (space for clock)" : "Home screen (calm grid)"}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {initialConfig.requiresAccessToken && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-neutral-500" htmlFor="access-token">
                    Deployment access token
                  </label>
                  <input
                    id="access-token"
                    type="password"
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    placeholder="Enter access token for this server"
                    className="w-full rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-950"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Price check + confirmation bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4 dark:border-neutral-800">
            <div className="text-xs text-neutral-600 dark:text-neutral-400">
              {initialConfig.generationEnabled ? (
                <>
                  Server key active · Cap: {remaining ?? initialConfig.maxPerVisitorPerDay} of{" "}
                  {initialConfig.maxPerVisitorPerDay} runs left today · Failed runs cost $0.
                </>
              ) : initialConfig.disabledReason ? (
                <>{initialConfig.disabledReason}</>
              ) : (
                <>
                  Gallery mode (no server key set) · Live catalog price: <strong>${catalogPrice}</strong> on{" "}
                  <code>{activeModel}</code> · Browse and download curated wallpapers below.
                </>
              )}
            </div>

            {!pendingQuote ? (
              <button
                type="submit"
                disabled={busy !== null}
                className="inline-flex items-center gap-2 rounded-xl bg-neutral-950 px-4 py-2 text-sm font-medium text-white transition hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-neutral-950 dark:hover:bg-neutral-200"
              >
                {busy === "quote" ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Checking price...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Check price (${catalogPrice})
                  </>
                )}
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Quoted: <strong>${pendingQuote.costUsd} USD</strong> ({pendingQuote.model})
                </span>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => setPendingQuote(null)}
                  className="rounded-xl border border-neutral-300 px-3 py-2 text-xs font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={handleGenerate}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
                >
                  {busy === "generate" ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Generating...
                    </>
                  ) : (
                    <>Confirm and generate (${pendingQuote.costUsd})</>
                  )}
                </button>
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
            >
              {error}
            </div>
          )}
        </form>
      </section>

      {/* Gallery filters */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["all", `All (${allItems.length})`],
              ["desktop", `Desktop (${allItems.filter((i) => i.orientation === "desktop").length})`],
              ["phone", `Phone (${allItems.filter((i) => i.orientation === "phone").length})`],
              ...(customItems.length > 0 ? [["custom", `Created (${customItems.length})`]] : []),
            ] as Array<[FilterTab, string]>
          ).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                filter === tab
                  ? "bg-neutral-950 text-white dark:bg-white dark:text-neutral-950"
                  : "text-neutral-600 hover:bg-neutral-200/70 dark:text-neutral-400 dark:hover:bg-neutral-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-neutral-500">Select any wallpaper to preview full size or download.</p>
      </div>

      {/* Gallery Grid */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {visibleItems.map((item) => (
          <article
            key={item.id}
            className="group overflow-hidden rounded-2xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"
          >
            <button
              type="button"
              onClick={() => setSelected(item)}
              className="relative block w-full overflow-hidden bg-neutral-100 text-left dark:bg-neutral-950"
            >
              <div className={item.orientation === "phone" ? "aspect-[9/14]" : "aspect-[16/10]"}>
                <img
                  src={item.imageUrl}
                  alt={item.title}
                  loading="lazy"
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                />
              </div>
              <span className="absolute top-2.5 left-2.5 rounded-md bg-black/65 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs">
                {item.orientation === "phone" ? "Phone" : "Desktop"} · {item.aspectRatio}
              </span>
              {item.isCustom && (
                <span className="absolute top-2.5 right-2.5 rounded-md bg-indigo-600 px-2 py-0.5 text-[11px] font-medium text-white">
                  New · ${item.costUsd}
                </span>
              )}
            </button>

            <div className="flex items-center justify-between gap-2 p-3.5">
              <div className="min-w-0">
                <h2 className="truncate text-sm font-medium">{item.title}</h2>
                <p className="truncate text-xs text-neutral-500">{item.prompt}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  title="Copy prompt"
                  onClick={() => handleCopyPrompt(item)}
                  className="rounded-lg border border-neutral-200 p-2 text-neutral-600 transition hover:bg-neutral-100 hover:text-neutral-950 dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                >
                  {copiedId === item.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
                <a
                  href={item.downloadUrl}
                  download
                  title="Download wallpaper"
                  className="rounded-lg border border-neutral-200 p-2 text-neutral-600 transition hover:bg-neutral-100 hover:text-neutral-950 dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                >
                  <Download className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          </article>
        ))}
      </section>

      {/* Footer */}
      <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-6 text-xs text-neutral-500 dark:border-neutral-800">
        <p>
          Open-source MIT starter built with{" "}
          <a
            className="underline underline-offset-4"
            href="https://github.com/leap-ai/leap-js"
            rel="noreferrer"
            target="_blank"
          >
            @leap-ai/sdk
          </a>{" "}
          and the{" "}
          <a
            className="underline underline-offset-4"
            href="https://www.tryleap.ai/docs/quickstart?utm_source=github&utm_medium=referral&utm_campaign=wallpapers_ai&utm_content=footer"
            rel="noreferrer"
            target="_blank"
          >
            Leap API
          </a>
          .
        </p>
        <div className="flex items-center gap-4">
          <a
            className="hover:text-neutral-900 dark:hover:text-neutral-100"
            href="https://www.tryleap.ai/docs/examples/github?utm_source=github&utm_medium=referral&utm_campaign=wallpapers_ai&utm_content=footer"
            rel="noreferrer"
            target="_blank"
          >
            All GitHub examples
          </a>
          <a
            className="hover:text-neutral-900 dark:hover:text-neutral-100"
            href="https://github.com/leap-ai/skills"
            rel="noreferrer"
            target="_blank"
          >
            Leap Agent Skills
          </a>
        </div>
      </footer>

      {/* Lightbox preview modal */}
      {selected && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
          onClick={() => setSelected(null)}
        >
          <div
            className="max-h-[92vh] w-full max-w-4xl overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-950 text-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-neutral-800 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{selected.title}</p>
                <p className="truncate text-xs text-neutral-400">
                  {selected.orientation === "phone" ? "Phone" : "Desktop"} · {selected.aspectRatio}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close preview"
                onClick={() => setSelected(null)}
                className="rounded-lg p-1.5 text-neutral-400 hover:bg-neutral-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex max-h-[65vh] items-center justify-center bg-black p-4">
              <img
                src={selected.imageUrl}
                alt={selected.title}
                className="max-h-[60vh] w-auto rounded-lg object-contain"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-800 px-4 py-3">
              <p className="max-w-xl text-xs text-neutral-300">{selected.prompt}</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPrompt(selected.prompt.slice(0, 200));
                    setSize(selected.orientation === "phone" ? "phone" : "desktop");
                    setSelected(null);
                    clearQuoteOnInputChange();
                  }}
                  className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-medium hover:bg-neutral-800"
                >
                  Use prompt
                </button>
                <a
                  href={selected.downloadUrl}
                  download
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-neutral-950 hover:bg-neutral-200"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
