import Link from "next/link";
import { preload } from "react-dom";
import { extensionURL } from "@/lib/extension";
import { defaultDarkPalette } from "@/lib/palette";
import { presetForTheme, presets } from "@/lib/palette-presets";
import { previewHref } from "@/lib/preview-catalog";
import ColorLayers from "./ColorLayers";
import HomeHeader, { ChromeLogo } from "./HomeHeader";
import InstallLink from "./InstallLink";
import styles from "./ExtensionPage.module.css";

const samples = previewHref("/", defaultDarkPalette, "System", "System", []);
/** Vivid palettes that stay clear on a dark site. */
const [first, second, third, ...others] = [215, 284, 259, 291, 344, 250].map(number => presetForTheme(presets.find(preset => preset.id === `sanzo-wada-${number}`)!, true));
/** The page scrolls through three. More would keep people on one screen for too long. */
const scrolled = [first!, second!, third!], offered = [...scrolled, ...others];

export default function ExtensionPage({ canAdd }: { canAdd: boolean }) {
  for (const font of ["familjen-grotesk-latin", "geist-latin-400", "geist-latin-500"]) preload(`/fonts/${font}.woff2`, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  const add = (className: string) => canAdd ? <a className={className} href={extensionURL} target="_blank" rel="noopener noreferrer"><ChromeLogo />Add to Chrome</a> : <InstallLink className={className} />;
  const browse = (className: string) => <Link className={className} href={samples} prefetch={false}>Try sample sites</Link>;
  const actions = <div className={styles.actions} data-actions>{add(styles.main!)}{browse(styles.quiet!)}</div>;
  return <div className={styles.page} data-app-ready>
    <main>
      <ColorLayers picks={scrolled} more={offered} header={<HomeHeader className={styles.over} />} end={<>{actions}<Link className={styles.privacy} href="/privacy">Extension privacy</Link></>}>
        <h1 id="extension-title">Change the colors of any website.</h1>
        <p>Hexmix is a free Chrome extension for designers and developers.<span className={styles.wide}> See a new palette on the real page before you touch the code.</span></p>
        {actions}
      </ColorLayers>
    </main>
  </div>;
}
