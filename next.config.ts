import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Permite acesso via domínio de preview sem aviso de cross-origin no dev
  allowedDevOrigins: ["preview-chat-3eafe37a-5c5f-4ad9-bd96-84b8433c0e67.space-z.ai"],
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
};

export default nextConfig;
