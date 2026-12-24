"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { copyText } from "@/lib/clipboard";
import { extensionURL } from "@/lib/extension";
import { ChromeLogo } from "./HomeHeader";
import styles from "./ExtensionPage.module.css";

/** Phones and tablets can't add the extension. An iPad says it is a Mac, but a Mac has no touch screen. */
function handheld() {
  const { userAgent, maxTouchPoints } = navigator;
  if (/iPhone|iPod|Android.*Mobile/.test(userAgent)) return "Phones";
  return /iPad|Android/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1) ? "Tablets" : null;
}

/** Opens the Chrome Web Store on a computer. On a phone or tablet, offers to send the link to one. */
export default function InstallLink({ className }: { className: string }) {
  const [devices, setDevices] = useState<string | null>(null);
  const page = useRef<Element | null>(null);
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    const found = handheld();
    if (!found) return;
    event.preventDefault();
    page.current = event.currentTarget.closest("[data-app-ready]");
    setDevices(found);
  };
  return <>
    <a className={className} href={extensionURL} target="_blank" rel="noopener noreferrer" onClick={open}><ChromeLogo />Install the Chrome extension</a>
    {devices && createPortal(<ShareSheet devices={devices} onClose={() => setDevices(null)} />, page.current ?? document.body)}
  </>;
}

function ShareSheet({ devices, onClose }: { devices: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [label, setLabel] = useState("Share the link");
  useEffect(() => { dialog.current!.showModal(); }, []);
  const close = () => dialog.current?.close();
  const share = async () => {
    if (typeof navigator.share === "function") {
      try { await navigator.share({ title: "Hexmix", url: extensionURL }); close(); return; }
      catch (error) { if (error instanceof DOMException && (error.name === "AbortError" || error.name === "InvalidStateError")) return; }
    }
    setLabel(await copyText(extensionURL, dialog.current!) ? "Link copied" : "Couldn’t copy the link");
  };
  return <dialog ref={dialog} className={styles.sheet} aria-labelledby="install-title" onClose={onClose} onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div>
      <h2 id="install-title">Install it on your computer</h2>
      <p>{devices} can’t add Chrome extensions. Send yourself the link and open it in Chrome.</p>
      <button type="button" onClick={share} aria-live="polite">{label}</button>
      <button type="button" onClick={close}>Not now</button>
    </div>
  </dialog>;
}
