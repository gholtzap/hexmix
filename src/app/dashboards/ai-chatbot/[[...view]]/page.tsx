import Studio from "@/components/Studio";
import { notFound } from "next/navigation";
import { dashboardPalettes } from "@/lib/previews";
import {workspaceViews} from "@/lib/workspace-views";
const views=Object.keys(workspaceViews);
export const metadata = { title: "AI Chatbot — Color preview" };
export const dynamicParams = false;
export function generateStaticParams() {
  return [{ view: [] }, ...views.map(view => ({ view: [view] }))];
}
export default async function Page({ params }: { params: Promise<{ view?: string[] }> }) {
  const { view = [] } = await params;
  if (view.length > 1 || (view[0] && !views.includes(view[0]))) notFound();
  return <Studio preview={`/dashboard-previews/workspace/app?view=${view[0] || "chat"}`} defaultPalette={dashboardPalettes.chatbot} waitForPreview />;
}
