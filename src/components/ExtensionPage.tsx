import Link from "next/link";
import { preload } from "react-dom";
import { extensionURL } from "@/lib/extension";
import { defaultDarkPalette } from "@/lib/palette";
import { presetForTheme, presets } from "@/lib/palette-presets";
import { previewHref } from "@/lib/preview-catalog";
import ColorLayers from "./ColorLayers";
import InstallLink from "./InstallLink";
import styles from "./ExtensionPage.module.css";

const samples = previewHref("/", defaultDarkPalette, "System", "System", []);
/** Vivid palettes that stay clear on a dark site. The page opens with the first and changes to the second. */
const picks = [215, 259, 284, 291, 344, 250].map(number => presetForTheme(presets.find(preset => preset.id === `sanzo-wada-${number}`)!, true));

export default function ExtensionPage({ canAdd }: { canAdd: boolean }) {
  for (const weight of [400, 500]) preload(`/fonts/geist-latin-${weight}.woff2`, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  const add = (className: string) => canAdd ? <a className={className} href={extensionURL} target="_blank" rel="noopener noreferrer">Add to Chrome</a> : <InstallLink className={className} />;
  const browse = (className: string) => <Link className={className} href={samples} prefetch={false}>Try sample sites</Link>;
  const actions = <div className={styles.actions} data-actions>{add(styles.main!)}{browse(styles.quiet!)}</div>;
  const header = <header className={styles.header}>
    <Link className={styles.brand} href="/" prefetch={false}><img src="/hexmix-mark.webp" width={36} height={36} alt="" />Hexmix</Link>
    <a className={`${styles.quiet} ${styles.wide}`} href="https://github.com/gholtzap/hexmix" target="_blank" rel="noopener noreferrer">GitHub</a>
  </header>;
  return <div className={styles.page} data-app-ready>
    <main>
      <ColorLayers picks={picks} header={header} end={actions}>
        <h1 id="extension-title">Change the colors of any website.</h1>
        <p>Hexmix is a free Chrome extension for designers and developers.<span className={styles.wide}> See a new palette on the real page before you touch the code.</span></p>
        {actions}
      </ColorLayers>
    </main>
    <footer className={styles.footer}><a className={styles.narrow} href="https://github.com/gholtzap/hexmix" target="_blank" rel="noopener noreferrer">GitHub</a><Link href="/privacy">Extension privacy</Link></footer>
  </div>;
}
