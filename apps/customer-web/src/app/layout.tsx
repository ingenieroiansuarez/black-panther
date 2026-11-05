import { cssVariablesStylesheet } from "@bp/design-tokens";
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

export const viewport: Viewport = { themeColor: "#100C14", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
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
