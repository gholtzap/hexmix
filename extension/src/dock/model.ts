// The dock's state: what the page should show, the open panel, and what the user is doing.
//
// Transition table (state → event → next state). Events not listed for a mode are ignored.
//
// | Mode      | Event           | Condition            | Next                                            |
// |-----------|-----------------|----------------------|-------------------------------------------------|
// | idle      | commit(look)    | differs from current | history gains look after index; preview cleared |
// | idle      | preview(look)   |                      | preview = look (shown on the page, not saved)   |
// | idle      | undo / redo     | history has a step   | index moves; preview cleared                    |
// | idle      | open(panel)     |                      | panel = panel (same panel again closes it)      |
// | idle      | close           |                      | panel = none; preview cleared                   |
// | idle      | lock(role)      |                      | role toggles in locked                          |
// | idle      | compareStart    |                      | mode = comparing (page shows original colors)   |
// | comparing | compareEnd      |                      | mode = idle                                     |
// | idle      | pickStart(role) |                      | mode = picking; panel kept; dock hidden, window inert |
// | picking   | pickEnd         |                      | mode = idle                                     |
//
// What the page shows is derived, never stored: original colors while comparing, otherwise the
// preview if there is one, otherwise the current history entry.

import type { Role } from "../../../src/lib/palette.ts";
import { sameLook, type SiteLook } from "../look.ts";

export type Panel = { kind: "none" } | { kind: "browse" } | { kind: "edit"; role: Role } | { kind: "fonts" } | { kind: "save" } | { kind: "settings" };
export type Mode = "idle" | "comparing" | "picking";

export type State = {
  history: SiteLook[];
  index: number;
  preview: SiteLook | null;
  /** The preview is one step of a drag, so the page follows it quickly. */
  dragging: boolean;
  panel: Panel;
  mode: Mode;
  locked: Role[];
};

export type Event =
  | { type: "commit"; look: SiteLook }
  | { type: "preview"; look: SiteLook | null; dragging?: boolean }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "open"; panel: Panel }
  | { type: "close" }
  | { type: "lock"; role: Role }
  | { type: "compareStart" }
  | { type: "compareEnd" }
  | { type: "pickStart" }
  | { type: "pickEnd" };

const historyLimit = 100;

export const initialState = (look: SiteLook): State => ({ history: [look], index: 0, preview: null, dragging: false, panel: { kind: "none" }, mode: "idle", locked: [] });

export const current = (state: State) => state.history[state.index];

/** What the page should show: null means the site's original colors and fonts. */
export const shown = (state: State): SiteLook | null => (state.mode === "comparing" ? null : state.preview ?? current(state));

const samePanel = (a: Panel, b: Panel) => a.kind === b.kind && (a.kind !== "edit" || a.role === (b as { role: Role }).role);

export function transition(state: State, event: Event): State {
  if (state.mode === "comparing") return event.type === "compareEnd" ? { ...state, mode: "idle" } : state;
  if (state.mode === "picking") return event.type === "pickEnd" ? { ...state, mode: "idle" } : state;
  switch (event.type) {
    case "commit": {
      if (sameLook(event.look, current(state))) return { ...state, preview: null };
      const history = [...state.history.slice(0, state.index + 1), event.look].slice(-historyLimit);
      return { ...state, history, index: history.length - 1, preview: null };
    }
    case "preview":
      return { ...state, preview: event.look, dragging: !!event.look && !!event.dragging };
    case "undo":
      return state.index > 0 ? { ...state, index: state.index - 1, preview: null } : state;
    case "redo":
      return state.index < state.history.length - 1 ? { ...state, index: state.index + 1, preview: null } : state;
    case "open":
      return { ...state, panel: samePanel(state.panel, event.panel) ? { kind: "none" } : event.panel, preview: null };
    case "close":
      return { ...state, panel: { kind: "none" }, preview: null };
    case "lock":
      return { ...state, locked: state.locked.includes(event.role) ? state.locked.filter((r) => r !== event.role) : [...state.locked, event.role] };
    case "compareStart":
      return { ...state, mode: "comparing", preview: null };
    case "pickStart":
      return { ...state, mode: "picking", preview: null };
    default:
      return state;
  }
}
