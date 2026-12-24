import "./globals.css";
import type { Metadata } from "next";
import { Suspense } from 'react';
import SharedStateProvider from '@/components/SharedStateProvider';

export const metadata: Metadata = {
  title: { default: "Hexmix", template: "%s | Hexmix" },
  applicationName: "Hexmix",
  icons: { icon: "/hexmix-icon.png" },
  description: "Try color palettes and fonts on any website with the Hexmix Chrome extension.",
  openGraph: {
    siteName: "Hexmix",
    title: "Hexmix",
    description: "Try color palettes and fonts on any website with the Hexmix Chrome extension.",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <head><link rel="stylesheet" href="/fonts/fonts.css" /></head>
      <body><Suspense fallback={null}><SharedStateProvider>{children}</SharedStateProvider></Suspense></body>
    </html>
  );
}
