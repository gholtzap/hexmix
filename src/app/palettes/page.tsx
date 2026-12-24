import type { Metadata } from "next";
import Home from "@/components/Home";

export const metadata: Metadata = { title: { absolute: "Hexmix — Choose colors on real designs" }, description: "Choose colors and fonts, then see them on real designs." };
// Rendered for each visit, so the page is in the first response rather than waiting for its scripts to read the link.
export const dynamic = "force-dynamic";

/** The palette tool, which opens at / when the link carries colors or a shared view. */
export default function Page() { return <Home />; }
