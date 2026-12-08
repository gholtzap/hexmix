import {paletteQuery,type Palette} from "./palette.ts";
import type {FontName} from "./fonts.ts";
import {setElementRoles,type ElementRole} from "./element-roles.ts";
import { sitePreviews,dashboardPaths } from "./previews.ts";

export const previewCatalog = [
  { id: "workspace", path: dashboardPaths.chatbot, name: "AI Chatbot", category: "Dashboards" },
  ...Object.entries(sitePreviews).map(([site, preview]) => ({ id: site, path: `/${preview.slug}`, name: preview.name, category: "Homepages" })),
  { id: "infrastructure", path: dashboardPaths.infra, name: "Infra Dashboard", category: "Dashboards" },
];

export function previewHref(path:string,palette:Palette,heading:FontName,body:FontName,elementRoles:ElementRole[]=[]){
  const query=new URLSearchParams(paletteQuery(palette));
  query.set('heading',heading);query.set('body',body);
  setElementRoles(query,elementRoles);
  if (typeof window !== 'undefined') {
    const current = new URLSearchParams(window.location.search);
    for (const key of ['state', 'snapshot']) if (current.has(key)) query.set(key, current.get(key)!);
  }
  const hash = typeof window !== 'undefined' && window.location.hash.startsWith('#state=') ? window.location.hash : '';
  return `${path}?${query}${hash}`;
}

const prefetched = new Set<string>();
// Ask Chrome to fetch a site's editor page while the pointer rests on its link, so opening it skips that request.
// The pages ignore their query on the server and say so with No-Vary-Search, so the bare path matches any palette.
// The rule stays in the page because Chrome discards a prefetch once its rule is removed.
export function prefetchSite(path: string) {
  if (prefetched.has(path) || !HTMLScriptElement.supports?.("speculationrules")) return;
  prefetched.add(path);
  const rules = document.createElement("script");
  rules.type = "speculationrules";
  rules.textContent = JSON.stringify({ prefetch: [{ source: "list", urls: [path], expects_no_vary_search: "params" }] });
  document.head.append(rules);
}
