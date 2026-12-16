import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["sherpa-onnx-node", "node-llama-cpp"],
};

export default nextConfig;
