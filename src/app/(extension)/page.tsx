import type { Metadata } from "next";
import ExtensionPage from "@/components/ExtensionPage";

export const metadata: Metadata = { title: { absolute: "Hexmix — Change the colors of any website" } };

/** The home page for a browser that can't add the extension. next.config.ts sends the others to in-chrome, and links with colors to palettes, so this can be served without rendering it for each visit. */
export default function Page() { return <ExtensionPage canAdd={false} />; }
