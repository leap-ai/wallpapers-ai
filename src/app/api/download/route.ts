import { NextRequest, NextResponse } from "next/server";
import { fetchSafeImage, normalizeDownloadFilename } from "@/lib/download-service";
import { getCuratedWallpaper } from "@/lib/gallery";
import { getSigningSecret, verifyDownloadToken } from "@/lib/tokens";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const galleryId = req.nextUrl.searchParams.get("galleryId");
  const token = req.nextUrl.searchParams.get("token");

  let targetUrl: string | null = null;
  let baseFilename = "leap-wallpaper.jpg";
  let isPrivate = false;

  if (galleryId) {
    const item = getCuratedWallpaper(galleryId);
    if (!item) {
      return NextResponse.json({ error: "Gallery wallpaper not found." }, { status: 404 });
    }
    targetUrl = item.url;
    baseFilename = item.filename;
  } else if (token) {
    let secret: string;
    try {
      secret = getSigningSecret();
    } catch {
      return NextResponse.json({ error: "Download signing is not configured." }, { status: 503 });
    }
    const verified = verifyDownloadToken(secret, token);
    if (!verified) {
      return NextResponse.json({ error: "Invalid or expired download link." }, { status: 403 });
    }
    targetUrl = verified.url;
    baseFilename = verified.filename;
    isPrivate = true;
  } else {
    return NextResponse.json({ error: "Provide a galleryId or a signed token." }, { status: 400 });
  }

  try {
    const { stream, contentType } = await fetchSafeImage(targetUrl);
    const filename = normalizeDownloadFilename(baseFilename, contentType);
    return new NextResponse(stream, {
      status: 200,
      headers: {
        "content-type": contentType,
        "content-disposition": `attachment; filename="${filename}"`,
        "x-content-type-options": "nosniff",
        "cache-control": isPrivate ? "private, no-store" : "public, max-age=86400",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not download the image." },
      { status: 502 },
    );
  }
}
