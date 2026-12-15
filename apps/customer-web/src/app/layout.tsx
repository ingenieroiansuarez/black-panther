import { color, cssVariablesStylesheet, typography } from "@bp/design-tokens";
import "@bp/ui-web/styles.css";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AppProvider } from "@/lib/app-state";
import { Shell } from "./shell";

export const metadata: Metadata = {
  title: "Black Panther · Prototype",
  description: "Premium drinks, services and private events in San Diego. Prototype with simulated data.",
};

export const viewport: Viewport = { themeColor: color.bg.canvas, width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href={typography.webFontsHref} />
        <style id="bp-tokens" dangerouslySetInnerHTML={{ __html: cssVariablesStylesheet() }} />
      </head>
      <body>
        <AppProvider>
          <Shell>{children}</Shell>
        </AppProvider>
      </body>
    </html>
  );
}
