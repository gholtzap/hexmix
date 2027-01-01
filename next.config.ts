import type { NextConfig } from "next";
import { homeRewrites } from "./src/lib/extension";

// Without these, browsers ask about every file again on each visit: about 90 trips to open Avenlo a second time.
// Pictures and fonts follow the rule Tervix's and Nuvexa's files have in scripts/lib/preview-cache.mts.
const keepFiles = "public, max-age=3600, stale-while-revalidate=86400";
// Scripts and styles must match the page that loads them, so a kept copy is used for ten minutes at most, while a new one is fetched.
const keepHelpers = "public, max-age=0, stale-while-revalidate=600";
const cacheHeaders = process.env.NODE_ENV !== "production" ? [] : [
  ...[
    "/:folder(_astro|external|fonts|layers|scenes|dashboard-previews|preview-captures|extension-demo)/:file(.*\\.(?:avif|gif|jpg|json|mp4|png|svg|webp|woff2))",
    // The remaining folders under /assets are rewritten to Nuvexa's files, which set their own rule.
    "/assets/:file((?!framerusercontent|fonts\\.gstatic).*\\.(?:avif|gif|jpg|png|svg|webp|woff2))",
    "/:file([^/]+\\.(?:png|svg|webp))",
  ].map(source => ({ source, headers: [{ key: "Cache-Control", value: keepFiles }] })),
  ...["/:file([^/]+\\.(?:css|js))", "/vendor/:file(.*\\.js)", "/dashboard-previews/:file(.*\\.(?:css|js))", "/fonts/fonts.css"]
    .map(source => ({ source, headers: [{ key: "Cache-Control", value: keepHelpers }] })),
];

const config: NextConfig = {
  devIndicators: false,
  outputFileTracingIncludes: {
    "/api/preview/[site]/[[...path]]": ["./tervix/public/**/*", "./tervix/assets.json", "./tervix/route-aliases.json", "./nuvexa/public/**/*", "./nuvexa/assets.json"],
    "/render/avenlo": ["./src/previews/avenlo/content/**/*"],
    "/render/avenlo/[...view]": ["./public/source-pages/**/*"],
    "/render/avenlo/products/videocall-agent": ["./public/products/team-planning.html"],
    "/render/orvian": ["./src/previews/orvian/content/**/*"],
    "/render/orvian/[...view]": ["./src/previews/orvian/content/**/*"],
  },
  async rewrites() { return { beforeFiles: [
    ...homeRewrites,
    { source: "/render/tervix/:path*", destination: "/api/preview/tervix/:path*" },
    { source: "/render/nuvexa/:path*", destination: "/api/preview/nuvexa/:path*" },
    { source: "/render-assets/tervix/:path*", destination: "/api/preview/tervix/:path*" },
    { source: "/render-assets/nuvexa/:path*", destination: "/api/preview/nuvexa/:path*" },
    { source: "/assets/framerusercontent.com/:path*", destination: "/api/preview/nuvexa/assets/framerusercontent.com/:path*" },
    { source: "/assets/fonts.gstatic.com/:path*", destination: "/api/preview/nuvexa/assets/fonts.gstatic.com/:path*" },
  ],
  // These folders hold only files. Without this, a missing one opens as a sample site page that browsers would keep as the file.
  // The second rule covers the same kinds of root files as the caching rules above.
  afterFiles: ["/:folder(_astro|assets|external|fonts|layers|scenes|vendor|dashboard-previews|preview-captures|extension-demo)/:file(.*\\.[a-z0-9]+)", "/:file([^/]+\\.(?:css|js|png|svg|webp))"]
    .map(source => ({ source, destination: "/api/missing-file" })),
  }; },
  async headers() { return [
    ...cacheHeaders,
    ...["preview-contrast.js", "palette-contrast.js", "font-catalog.js", "fonts/:path*"].map(file => ({ source: `/${file}`, headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] })),
    // A page prefetched from the site menu still matches the click after the shared view state changes.
    // Ignore only `state`, and only on prefetches: ignoring every parameter let Chrome answer later in-app requests with a cached copy and its old query.
    ...["/:site(avenlo|tervix|orvian|nuvexa)", "/dashboards/:path*"].map(source => ({ source, has: [{ type: "header" as const, key: "sec-purpose", value: ".*prefetch.*" }], headers: [{ key: "No-Vary-Search", value: 'params=("state")' }] })),
  ]; },
  transpilePackages: ["@aicss/react"],
  turbopack: { root: process.cwd() },
};
export default config;
