import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Playwright 需要保持为 Node 外部依赖，不能被打包进 server bundle
  serverExternalPackages: ["playwright", "playwright-core"],
};

export default nextConfig;
