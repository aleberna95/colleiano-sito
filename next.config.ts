import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Il connettore per Claude si aggiunge come https://colleiano.it/mcp; la route vera è /api/mcp.
  async rewrites() {
    return [{ source: "/mcp", destination: "/api/mcp" }];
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
