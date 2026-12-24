import type { NextApiRequest, NextApiResponse } from "next";

/**
 * next.config.ts sends missing pictures, fonts and scripts here. Vercel answers a rewrite to /404 with a success status.
 * The caching rules there match by address, so without "no-store" a file added later would stay missing for returning visitors.
 * This is a pages route because an app route can't replace a Cache-Control header set in next.config.ts.
 */
export default function handler(_request: NextApiRequest, response: NextApiResponse) {
  response.setHeader("Cache-Control", "no-store");
  response.status(404).setHeader("Content-Type", "text/plain; charset=utf-8").send("Not found");
}
