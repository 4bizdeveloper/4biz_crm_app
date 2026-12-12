import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Allow the local development server to serve scripts to devices using this LAN host.
  allowedDevOrigins: ['192.168.20.4'],
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
