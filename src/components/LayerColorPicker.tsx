"use client";

import { ColorPicker, ColorPickerArea, ColorPickerContent, ColorPickerEyeDropper, ColorPickerFields, ColorPickerPanel, ColorPickerSlider } from "./reui/color-picker";
import { PopoverAnchor } from "./ui/popover";
import styles from "./ExtensionPage.module.css";

/** The palette tool's color picker, opened from a color on the homepage. Loaded when someone first reaches for a color. */
export default function LayerColorPicker({ anchor, name, value, onChange, onClose }: { anchor: HTMLElement; name: string; value: string; onChange: (color: string) => void; onClose: () => void }) {
  return <ColorPicker open value={value} format="hex" aria-label={`${name} color`} onOpenChange={open => { if (!open) onClose(); }} onValueChange={color => { if (color) onChange(color); }}>
    <PopoverAnchor virtualRef={{ current: anchor }} />
    <ColorPickerContent
      className={`color-picker-content ${styles.picker}`}
      side="bottom"
      align="end"
      sideOffset={8}
      collisionPadding={12}
      onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[data-slot="color-picker-area"]')?.focus({ preventScroll: true }); }}
      onCloseAutoFocus={event => { event.preventDefault(); if (document.activeElement === document.body) anchor.focus({ preventScroll: true }); }}
      // Another color takes the picker over, and the same one closes it. Both are up to the button.
      onInteractOutside={event => { if ((event.target as Element).closest?.("[data-picks]")) event.preventDefault(); }}
    >
      <ColorPickerPanel>
        <ColorPickerArea />
        <ColorPickerSlider channel="hue" />
        <div className={styles.exact}><ColorPickerFields formats={["hex"]} /><ColorPickerEyeDropper className="icon-button" /></div>
      </ColorPickerPanel>
    </ColorPickerContent>
  </ColorPicker>;
}
