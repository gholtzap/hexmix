import { fonts } from "../../browser/public/font-catalog.ts";
export { fonts };

export type FontName = keyof typeof fonts;

/** On the previews, "System" leaves each page its own fonts, so there is no font to export. */
export function chosenFont(name: FontName): FontName | undefined {
  return name === "System" ? undefined : name;
}

export const fontPairs = [
  { heading: "System", body: "System" },
  { heading: "Arial", body: "Verdana" },
  { heading: "Verdana", body: "Arial" },
  { heading: "Inter", body: "Inter" },
  { heading: "Space Grotesk", body: "DM Sans" },
  { heading: "Manrope", body: "Plus Jakarta Sans" },
  { heading: "Playfair Display", body: "Lora" },
  { heading: "Outfit", body: "Inter" },
] satisfies { heading: FontName; body: FontName }[];
