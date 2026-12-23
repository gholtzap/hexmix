"use client";

import { useEffect } from "react";

/** Tells the editor that the sample site in its frame has no page at this address. */
export default function ReportMissingPage() {
  useEffect(() => {
    if (window.parent !== window) window.parent.postMessage({ type: "preview-missing" }, window.location.origin);
  }, []);
  return null;
}
