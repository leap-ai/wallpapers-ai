import { isAllowedDownloadUrl } from "./tokens";

export const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

export function normalizeDownloadFilename(baseFilename: string, contentType: string): string {
  const ext = EXTENSION_BY_TYPE[contentType] ?? ".jpg";
  const safeBase = baseFilename
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .replace(/\.(jpg|jpeg|png|webp)$/i, "")
    .slice(0, 72);
  return `${safeBase || "leap-wallpaper"}${ext}`;
}

export interface SafeImageResult {
  stream: ReadableStream<Uint8Array>;
  contentType: string;
}

/**
 * Fetch an image from an allowed storage URL with at most one verified HTTPS redirect hop,
 * strict content-type validation, and a streaming byte cap.
 */
export async function fetchSafeImage(
  initialUrl: string,
  options: {
    fetchImpl?: typeof globalThis.fetch;
    maxBytes?: number;
    timeoutMs?: number;
    urlValidator?: (url: string) => boolean;
  } = {},
): Promise<SafeImageResult> {
  const fetchFn = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const maxBytes = options.maxBytes ?? MAX_DOWNLOAD_BYTES;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const validateUrl = options.urlValidator ?? isAllowedDownloadUrl;

  if (!validateUrl(initialUrl)) {
    throw new Error("Download URL host is not allowed.");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("Download timed out.")), timeoutMs);
  timeout.unref?.();

  async function fetchHop(url: string): Promise<Response> {
    return fetchFn(url, {
      method: "GET",
      redirect: "manual",
      signal: controller.signal,
    });
  }

  try {
    let upstream = await fetchHop(initialUrl);

    if (upstream.status >= 300 && upstream.status < 400) {
      const location = upstream.headers.get("location");
      void upstream.body?.cancel().catch(() => {});
      if (!location) {
        throw new Error("Redirect response did not provide a Location header.");
      }
      const nextUrl = new URL(location, initialUrl).toString();
      if (!validateUrl(nextUrl)) {
        throw new Error("Redirect target host is not allowed.");
      }
      upstream = await fetchHop(nextUrl);
      if (upstream.status >= 300 && upstream.status < 400) {
        void upstream.body?.cancel().catch(() => {});
        throw new Error("Too many redirects while downloading image.");
      }
    }

    if (!upstream.ok) {
      void upstream.body?.cancel().catch(() => {});
      throw new Error(`Image download failed (HTTP ${upstream.status}).`);
    }

    const contentType = (upstream.headers.get("content-type") ?? "image/jpeg")
      .split(";")[0]
      ?.trim()
      .toLowerCase();
    if (!contentType || !ALLOWED_IMAGE_TYPES.has(contentType)) {
      void upstream.body?.cancel().catch(() => {});
      throw new Error("Upstream response is not a supported image type.");
    }

    const contentLength = Number(upstream.headers.get("content-length") ?? "0");
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      void upstream.body?.cancel().catch(() => {});
      throw new Error("Image exceeds maximum download size.");
    }

    if (!upstream.body) {
      clearTimeout(timeout);
      return {
        contentType,
        stream: new ReadableStream<Uint8Array>({
          start(ctrl) {
            ctrl.close();
          },
        }),
      };
    }

    const reader = upstream.body.getReader();
    let total = 0;

    const stream = new ReadableStream<Uint8Array>({
      async pull(ctrl) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            clearTimeout(timeout);
            ctrl.close();
            return;
          }
          total += value.byteLength;
          if (total > maxBytes) {
            clearTimeout(timeout);
            await reader.cancel().catch(() => {});
            ctrl.error(new Error("Image exceeds maximum download size."));
            return;
          }
          ctrl.enqueue(value);
        } catch (err) {
          clearTimeout(timeout);
          ctrl.error(err);
        }
      },
      async cancel() {
        clearTimeout(timeout);
        await reader.cancel().catch(() => {});
      },
    });

    return { contentType, stream };
  } catch (err) {
    clearTimeout(timeout);
    throw err;
  }
}
