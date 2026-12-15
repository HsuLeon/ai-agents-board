import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  outputFileTracingRoot:process.cwd(),
  serverExternalPackages: ["typescript","quickjs-emscripten","unpdf"],
  devIndicators: false
};

export default nextConfig;
