import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["typescript","quickjs-emscripten"],
  devIndicators: false
};

export default nextConfig;
