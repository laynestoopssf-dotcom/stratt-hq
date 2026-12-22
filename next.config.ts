import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // SKILL.md playbooks are read from disk at request time by /api/stratt/*.
  outputFileTracingIncludes: {
    "/api/stratt/**": ["./skills/**/*.md"],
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
