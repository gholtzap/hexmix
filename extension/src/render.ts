// The controls are written for React and built with Preact (scripts/build-extension.mts).
// Preact runs effects a frame after drawing. React runs those of a click or key press before the next
// one, and the controls rely on that: a color typed as soon as its editor opens must not be replaced
// by the editor's own setup.
import { options } from "preact";

options.requestAnimationFrame = queueMicrotask;

export { createRoot } from "react-dom/client";
