import Link from "next/link";
import { preload } from "react-dom";
import { extensionURL } from "@/lib/extension";
import { defaultDarkPalette } from "@/lib/palette";
import { previewCatalog, previewHref } from "@/lib/preview-catalog";
import ExtensionDemo from "./ExtensionDemo";
import HomeHeader from "./HomeHeader";
import PreviewThumbnail from "./PreviewThumbnail";

const samples = previewHref("/", defaultDarkPalette, "System", "System", []);

export default function ExtensionPage({ canAdd }: { canAdd: boolean }) {
  // The demo's still picture is the largest thing on the page, and the browser would otherwise find it only after reading the styles.
  for (const [name, media] of [["wide", "(min-width: 601px)"], ["narrow", "(max-width: 600px)"]]) preload(`/extension-demo/${name}.webp`, { as: "image", fetchPriority: "high", media });
  const add = <a className={canAdd ? "extension-action" : "extension-link"} href={extensionURL} target="_blank" rel="noopener noreferrer">{canAdd ? "Add to Chrome" : "See the extension"}</a>;
  const browse = <Link className={canAdd ? "extension-link" : "extension-action"} href={samples} prefetch={false}>Try sample sites</Link>;
  return <div className="home-page" data-app-ready>
    <div className="home-shell">
      <HomeHeader />
      <main>
        <section className="extension-hero" aria-labelledby="extension-title">
          <h1 id="extension-title">Try new colors on any website.</h1>
          <p>Hexmix is a free Chrome extension. Open it on a page, pick a palette, and the site changes in front of you.</p>
          <div className="extension-actions">{canAdd ? <>{add}{browse}</> : <>{browse}{add}</>}</div>
          {!canAdd && <p className="extension-note">The extension needs Chrome on a computer.</p>}
        </section>
        <ExtensionDemo />
        <section className="extension-samples" aria-labelledby="samples-title">
          <h2 id="samples-title">Or try colors here, on sample sites</h2>
          <div className="home-preview-grid">
            {previewCatalog.map((preview) => <div className="home-preview-card" key={preview.path}>
              <Link className="home-preview-link" href={previewHref(preview.path, defaultDarkPalette, "System", "System", [])} prefetch={false}>
                <PreviewThumbnail id={preview.id} palette={defaultDarkPalette} />
                <div className="home-preview-caption"><h3>{preview.name}</h3></div>
              </Link>
            </div>)}
          </div>
        </section>
      </main>
      <footer className="extension-footer"><Link href="/privacy">Extension privacy</Link></footer>
    </div>
  </div>;
}
