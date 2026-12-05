import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Standalone output bundles only what the runtime needs, so the
  // Docker image doesn't carry node_modules or dev-time files.
  output: 'standalone',
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
