import { cssVariablesStylesheet } from "@bp/design-tokens";
import "@bp/ui-web/styles.css";
import "@bp/ops-web/ops.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Portal } from "./portal";

export const metadata: Metadata = {
  title: "Black Panther · Professional Portal (prototype)",
  description: "Operations prototype with simulated data. Not for production use.",
};

export const viewport: Viewport = { themeColor: "#100C14", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <style id="bp-tokens" dangerouslySetInnerHTML={{ __html: cssVariablesStylesheet() }} />
      </head>
      <body>
        <Portal>{children}</Portal>
      </body>
    </html>
  );
}
