import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Wallpapers AI — Built with the Leap API",
  description:
    "Describe a wallpaper, check the exact price first, and generate phone or desktop sizes with @leap-ai/sdk. Includes curated Leap wallpapers ready to download.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-neutral-50 text-neutral-950 dark:bg-neutral-950 dark:text-neutral-50">
        {children}
      </body>
    </html>
  );
}
