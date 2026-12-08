import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Extension privacy",
  description: "What the Hexmix Chrome extension reads, stores and sends.",
};

export default function Privacy() {
  return (
    <div className="document-page"><main className="document">
      <h1>Hexmix extension privacy</h1>
      <p className="document-date">Updated December 7, 2026</p>
      <p>The Hexmix Chrome extension recolors websites in your browser. It has no accounts, analytics or ads, and it doesn’t send your data to Hexmix or anyone else.</p>

      <h2>What it reads</h2>
      <p>When you open Hexmix on a page, it reads the page’s styles and colors so it can change them. This happens on your device.</p>

      <h2>What it stores</h2>
      <p>The extension keeps these in Chrome’s storage on your device:</p>
      <ul>
        <li>Palettes you save.</li>
        <li>The palette, fonts and photo setting you last used, overall and on each site where you opened Hexmix.</li>
        <li>Elements you picked for a color on a site.</li>
        <li>Sites where you turned on Keep.</li>
      </ul>
      <p>Removing the extension deletes this data.</p>

      <h2>What it downloads and opens</h2>
      <ul>
        <li>When a page uses stylesheets or pictures from another domain, the extension may download them from the same address the page uses so it can recolor them. Stylesheets and pictures from other sites are downloaded without your cookies. A picture from another address of the site you are on, such as your profile picture on the site’s image server, is downloaded with that site’s cookies, as the page itself downloads it. Recolored pictures stay in your browser.</li>
        <li>Open in Hexmix opens hexmix.dev with your palette and fonts in the link.</li>
      </ul>

      <h2>Permissions</h2>
      <ul>
        <li>Access to the current tab when you click the Hexmix icon, to recolor it.</li>
        <li>Storage, to keep the data above.</li>
        <li>Access to other sites, only if you allow it, to keep a palette on a site or recolor styles and pictures that come from another site.</li>
      </ul>

      <h2>Questions</h2>
      <p>Open an issue on <a href="https://github.com/gholtzap/hexmix/issues">GitHub</a>.</p>
    </main></div>
  );
}
