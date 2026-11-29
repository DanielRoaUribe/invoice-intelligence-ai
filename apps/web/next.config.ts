import type { NextConfig } from "next";

const apiOrigin = (
  process.env.INVOICE_INTELLIGENCE_API_ORIGIN ?? "http://127.0.0.1:3001"
).replace(/\/+$/, "");

// The rewrite destination is baked in at build time. A hosted build that falls
// back to the local default would ship a frontend that cannot reach the API.
if (
  process.env.VERCEL &&
  /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(apiOrigin)
) {
  throw new Error(
    "Set INVOICE_INTELLIGENCE_API_ORIGIN to the public API URL before building for production.",
  );
}

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${apiOrigin}/api/:path*`,
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
