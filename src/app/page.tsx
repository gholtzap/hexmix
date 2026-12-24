import type { Metadata } from "next";
import { headers } from "next/headers";
import ExtensionPage from "@/components/ExtensionPage";
import Home from "@/components/Home";
import { canAddExtension } from "@/lib/extension";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

// A link that carries colors or a shared view opens the palette tool; the plain address is the extension's page.
const opensPalettes = async ({ searchParams }: Props) => { const query = await searchParams; return ["colors", "state", "snapshot"].some((name) => name in query); };

export async function generateMetadata(props: Props): Promise<Metadata> {
  return await opensPalettes(props)
    ? { title: "Hexmix — Choose colors on real designs", description: "Choose colors and fonts, then see them on real designs." }
    : { title: "Hexmix — Try new colors on any website" };
}

export default async function Page(props: Props) {
  if (await opensPalettes(props)) return <Home />;
  return <ExtensionPage canAdd={canAddExtension((await headers()).get("user-agent") ?? "")} />;
}
