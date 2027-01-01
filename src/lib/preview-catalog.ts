import {paletteQuery,samePalette,type Palette} from "./palette.ts";
import type {FontName} from "./fonts.ts";
import {setElementRoles,type ElementRole} from "./element-roles.ts";
import { setStateParameter, stateForPage } from "../../browser/public/share-state.ts";
import { sitePreviews,dashboardPaths,pagePalette } from "./previews.ts";

/** Puts a font in a link, unless it's the one a page has without being told. */
export function setFont(query: URLSearchParams, key: 'heading' | 'body', font: string) {
  if (font === 'System') query.delete(key); else query.set(key, font);
}
/** Puts colors and fonts in a link, unless they're the ones its page opens with. */
export function setTheme(url: URL, palette: Palette, heading: string, body: string) {
  const own = pagePalette(url.pathname);
  if (own && samePalette(palette, own)) url.searchParams.delete('colors');
  else for (const [key, value] of new URLSearchParams(paletteQuery(palette))) url.searchParams.set(key, value);
  setFont(url.searchParams, 'heading', heading); setFont(url.searchParams, 'body', body);
}

export const previewCatalog = [
  { id: "workspace", path: dashboardPaths.chatbot, name: "AI Chatbot", category: "Dashboards" },
  ...Object.entries(sitePreviews).map(([site, preview]) => ({ id: site, path: `/${preview.slug}`, name: preview.name, category: "Homepages" })),
  { id: "infrastructure", path: dashboardPaths.infra, name: "Infra Dashboard", category: "Dashboards" },
];

export function previewHref(path:string,palette:Palette,heading:FontName,body:FontName,elementRoles:ElementRole[]=[]){
  const url=new URL(path,'https://hexmix.invalid');
  setTheme(url,palette,heading,body);
  setElementRoles(url.searchParams,elementRoles);
  if (typeof window !== 'undefined') {
    const current = new URL(window.location.href), snapshot = current.searchParams.get('snapshot');
    if (snapshot) url.searchParams.set('snapshot', snapshot);
    setStateParameter(url, stateForPage(current, path));
  }
  return url.pathname + url.search + url.hash;
}

const prefetched = new Set<string>();
// Ask Chrome to fetch a site's editor page while the pointer rests on its link, so opening it skips that request.
// Prefetch the link's own URL. The pages tell Chrome to ignore only `state`, which changes while the menu is open.
// The rule stays in the page because Chrome discards a prefetch once its rule is removed.
export function prefetchSite(href: string) {
  const url = href.split('#')[0];
  if (prefetched.has(url) || !HTMLScriptElement.supports?.("speculationrules")) return;
  prefetched.add(url);
  const rules = document.createElement("script");
  rules.type = "speculationrules";
  rules.textContent = JSON.stringify({ prefetch: [{ source: "list", urls: [url], expects_no_vary_search: 'params=("state")' }] });
  document.head.append(rules);
}
