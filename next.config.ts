import type { NextConfig } from "next";

// Production uses inline Next bootstrap data. Limit third-party scripts and
// frames to the integrations used on the public pages. Keep HMR local in dev.
const contentPolicy = [
  "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'self'",
  "script-src-attr 'none'",
  "frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com",
  ...(process.env.NODE_ENV === "production" ? [
    "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://www.googletagmanager.com",
    "connect-src 'self' https://challenges.cloudflare.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
  ] : []),
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: contentPolicy },
  { key: "Strict-Transport-Security", value: "max-age=15552000" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  agentRules: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      ...["/admin/:path*", "/api/:path*", "/reservar/estado"].map((source) => ({ source, headers: [
        { key: "Cache-Control", value: "private, no-store" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
      ] })),
    ];
  },
  async redirects() {
    return [
      {
        source: "/",
        has: [{ type: "host", value: "www.macasmoonglampings.com" }],
        destination: "https://macasmoonglampings.com/",
        permanent: true,
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.macasmoonglampings.com" }],
        destination: "https://macasmoonglampings.com/:path*",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
