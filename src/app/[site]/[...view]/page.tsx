import { notFound } from 'next/navigation';
import destinations from '@/lib/site-destinations.json';
import { sitePreviews,siteIdForSlug } from '@/lib/previews';
// Built ahead of time, these pages come from the cache. Built per request, React streams the preview frame and then moves it,
// which makes the browser load the preview twice. Any other address is built on its first visit and kept.
export function generateStaticParams() {
  return Object.entries(sitePreviews).flatMap(([id,preview])=>Object.keys(destinations[id as keyof typeof destinations] ?? {})
    .map(path=>path.replace(/^\.?\/?/,'').split('/').filter(Boolean)).filter(view=>view.length).map(view=>({site:preview.slug,view})));
}
export async function generateMetadata({params}:{params:Promise<{site:string;view:string[]}>}) {
  const {site,view}=await params;const id=siteIdForSlug(site);
  const records=id?destinations[id] as Record<string,{title:string}>:{};
  const path=view.join('/');
  return {title:id?`${sitePreviews[id].name} · ${(records[path] || records['./'+path])?.title || 'Page preview'}`:'Page preview'};
}
export default async function Page({ params }: { params: Promise<{ site: string; view: string[] }> }) {
  const { site, view } = await params;
  const id=siteIdForSlug(site);
  const preview=id?sitePreviews[id]:undefined;
  if (!preview||!id) notFound();
  return null;
}
