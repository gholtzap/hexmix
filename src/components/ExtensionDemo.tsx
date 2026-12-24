"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import IconButton from "./IconButton";

/** A recording of the extension in use. Made by `npm run capture:extension-demo`. */
export default function ExtensionDemo() {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    // The browser may refuse to start it, as in a low-power mode; the button still can.
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) video.current?.play().catch(() => {});
  }, []);
  return <div className="extension-demo">
    <div className="extension-demo-screen"><video ref={video} muted loop playsInline preload="metadata" aria-label="Hexmix changing a website’s colors" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}>
      <source src="/extension-demo/narrow.mp4" type="video/mp4" media="(max-width: 600px)" />
      <source src="/extension-demo/wide.mp4" type="video/mp4" />
    </video></div>
    <IconButton className="icon-button extension-demo-toggle" aria-label={playing ? "Pause" : "Play"} onClick={() => { if (playing) video.current?.pause(); else void video.current?.play(); }}>
      {playing ? <Pause size={16} strokeWidth={1.25} /> : <Play size={16} strokeWidth={1.25} />}
    </IconButton>
  </div>;
}
