import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

// @axion/shared is linked from ../shared, so the root covers both packages.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const hosted = process.env.VERCEL === "1" || Boolean(process.env.VERCEL_ENV);
const configuredApi = process.env.NEXT_PUBLIC_API_URL;
const api = new URL(configuredApi ?? (
  hosted ? "https://axionwallet-demo-api.azurewebsites.net" : "http://localhost:4000"
));

if (
  !["http:", "https:"].includes(api.protocol) ||
  api.username || api.password || api.pathname !== "/" || api.search || api.hash
) {
  throw new Error("NEXT_PUBLIC_API_URL must be an HTTP(S) origin without credentials or a path");
}
if (process.env.VERCEL_ENV === "production" && (
  api.protocol !== "https:" ||
  !api.hostname.includes(".") ||
  api.hostname === "localhost" ||
  api.hostname.endsWith(".localhost") ||
  /^127\./.test(api.hostname) ||
  api.hostname === "0.0.0.0"
)) {
  throw new Error("Vercel production requires a public HTTPS NEXT_PUBLIC_API_URL");
}

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_API_URL: api.origin },
  cacheComponents: true,
  partialPrefetching: true,
  outputFileTracingRoot: root,
  turbopack: {
    root,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
