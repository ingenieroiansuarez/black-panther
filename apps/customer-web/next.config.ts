import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  transpilePackages: [
    "@bp/ui-web",
    "@bp/i18n",
    "@bp/design-tokens",
    "@bp/api-client",
    "@bp/contracts",
    "@bp/domain",
    "@bp/simulator-sdk",
  ],
  poweredByHeader: false,
  // Linting runs as its own CI step (`pnpm lint`) with the shared flat config.
  eslint: { ignoreDuringBuilds: true },
};

export default config;
