import { randomUUID } from "node:crypto"

// One id per build (Step 18). The service worker's cache is named after it, so a new build replaces every cached file.
// It is set once in the environment, so the build's worker processes, which load this file again, use the same id.
process.env.FLYT_BUILD_ID ||= randomUUID().replace(/-/g, "").slice(0, 16)
const buildId = process.env.FLYT_BUILD_ID

/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    unoptimized: true,
  },
  generateBuildId: async () => buildId,
  // Every built file's address carries the build id (?dpl=...), so a worker or browser cache can never hand a new page
  // an old file that happens to have the same name.
  deploymentId: buildId,
  env: { NEXT_PUBLIC_BUILD_ID: buildId },
}

export default nextConfig
