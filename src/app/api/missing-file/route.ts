/** next.config.ts sends missing pictures, fonts and scripts here. Vercel answers a rewrite to /404 with a success status. */
export function GET() {
  return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
