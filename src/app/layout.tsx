import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const metadataBase = new URL(`${protocol}://${host}`);
  const description = "მიწისქვეშა ნარჩენების კონტეინერების სამუშაოების მართვის უკუკავშირის ალფა";
  return {
    metadataBase,
    title: { default: "GT Underground", template: "%s · GT Underground" },
    description,
    applicationName: "GT Underground",
    manifest: "/manifest.webmanifest",
    openGraph: {
      type: "website",
      title: "GT Underground — Feedback Alpha",
      description,
      images: [{ url: "/og.png", width: 1792, height: 1024, alt: "GT Underground Feedback Alpha" }],
    },
    twitter: {
      card: "summary_large_image",
      title: "GT Underground — Feedback Alpha",
      description,
      images: ["/og.png"],
    },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#f4f7f4",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ka">
      <body>{children}</body>
    </html>
  );
}
