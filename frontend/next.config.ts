import type { NextConfig } from "next";

// The browser only ever talks to this app's own address. Next forwards /api/* to the backend, which makes the sign-in cookies
// first-party (SameSite=Lax works in every browser). Set API_PROXY_URL to the backend address when it is not on this machine.
const API_PROXY_URL = process.env.API_PROXY_URL ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  // Other devices on the same Wi-Fi/LAN open the dev server by this machine's address; without these entries the dev assets and hot reload are blocked for them.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*", "*.local"],
  // The proxy keeps a copy of each request body up to this size. The default is 10 MB; Excel uploads are allowed up to 25 MB.
  experimental: { proxyClientMaxBodySize: "30mb" },
  async redirects() {
    // the three masters moved to the new Master management screens
    return [
      { source: "/master/customers", destination: "/masters", permanent: false },
      { source: "/master/products", destination: "/masters/products", permanent: false },
      { source: "/master/locations", destination: "/masters/locations", permanent: false },
    ];
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_PROXY_URL}/api/:path*` }];
  },
  cacheComponents: true,
  partialPrefetching: true,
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
