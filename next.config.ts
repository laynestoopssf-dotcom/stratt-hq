import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // SKILL.md playbooks and brand wiki repo defaults are read from disk at request time by /api/stratt/* and
  // by the webhooks that auto-draft (lead-ingest, cal).
  outputFileTracingIncludes: {
    "/api/stratt/**": ["./skills/**/*.md", "./wiki/**/*.md"],
    "/api/webhooks/**": ["./skills/**/*.md", "./wiki/**/*.md"],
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
