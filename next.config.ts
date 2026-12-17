import os from "node:os";
import type { NextConfig } from "next";

// guests open the QR menu from their phones on the restaurant Wi-Fi, i.e. this computer's LAN address
const lan = Object.values(os.networkInterfaces())
  .flat()
  .flatMap((n) => (n && n.family === "IPv4" && !n.internal ? [n.address] : []));

const nextConfig: NextConfig = {
  allowedDevOrigins: lan,
  cacheComponents: true,
  partialPrefetching: true,
  serverExternalPackages: ["better-sqlite3"],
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
