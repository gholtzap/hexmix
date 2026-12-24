import type { Metadata } from "next";
import ExtensionPage from "@/components/ExtensionPage";

export const metadata: Metadata = { title: { absolute: "Hexmix — Change the colors of any website" }, alternates: { canonical: "https://hexmix.dev/" } };

/** The home page for a browser that can add the extension. */
export default function Page() { return <ExtensionPage canAdd />; }
