"use client";

import { useEffect, type RefObject } from 'react';

const popups = '[role="menu"], [role="dialog"], dialog[open], .chat-input-area, .vc-agent-form, .vc-mobile-tools';
const onlyText = (nodes: NodeList) => [...nodes].every(node => node.nodeType === Node.TEXT_NODE);
/** Text typed outside a popup, like an animated headline. At most it moves a popup by moving the page. */
const isPageText = (record: MutationRecord) => record.type === 'childList' && onlyText(record.addedNodes) && onlyText(record.removedNodes) && !(record.target as Element).closest?.(popups);

export function usePreviewToolbarClearance(frame: RefObject<HTMLIFrameElement | null>, toolbar: HTMLElement | null, source: string) {
  useEffect(() => {
    const child = frame.current;
    const anchor = toolbar?.closest<HTMLElement>('.toolbar-anchor');
    if (!child || !toolbar || !anchor) return;
    const studio = anchor.closest<HTMLElement>('.studio');
    let disconnect = () => {};
    const reset = () => { anchor.style.removeProperty('bottom'); anchor.removeAttribute('data-preview-toolbar-hidden'); };
    const setClearance = (value: string) => { if (studio && studio.style.getPropertyValue('--toolbar-clearance') !== value) studio.style.setProperty('--toolbar-clearance', value); };
    const clear = () => { reset(); setClearance(''); };
    const connect = () => {
      disconnect();
      const document = child.contentDocument, view = document?.defaultView;
      if (!document?.body || !view || document.URL === 'about:blank') return;
      let textTimer: ReturnType<typeof setTimeout> | undefined;
      const update = () => {
        clearTimeout(textTimer); textTimer = undefined;
        reset();
        const base = anchor.getBoundingClientRect(), bounds = child.getBoundingClientRect();
        if (!base.width || !bounds.width) { setClearance(''); return; }
        if (document.body.classList.contains('drawer-open') || document.querySelector('.vc-sidebar.is-open')) {
          setClearance(''); anchor.setAttribute('data-preview-toolbar-hidden', ''); return;
        }
        const scale = bounds.width / view.innerWidth;
        const baseline = innerHeight - base.bottom;
        let bottom = baseline;
        const boxes: Pick<DOMRect, 'top' | 'right' | 'bottom' | 'left'>[] = [];
        for (const popup of document.querySelectorAll(popups)) {
          const style = view.getComputedStyle(popup), box = popup.getBoundingClientRect();
          if (popup.getAttribute('aria-hidden') === 'true' || style.display === 'none' || style.visibility === 'hidden' || !box.width || !box.height) continue;
          const top = bounds.top + box.top * scale, lower = bounds.top + box.bottom * scale;
          const left = bounds.left + box.left * scale, right = bounds.left + box.right * scale;
          boxes.push({ top, bottom: lower, left, right });
        }
        for (const box of boxes.sort((a, b) => b.top - a.top)) {
          if (box.left < base.right && box.right > base.left && box.top < innerHeight - bottom && box.bottom > innerHeight - bottom - base.height) bottom = Math.max(bottom, innerHeight - box.top + 8);
        }
        setClearance(`${bottom + base.height + 8}px`);
        // Tell the preview how much of its bottom edge the toolbar covers, so it can pad its content.
        const covered = `${Math.max(0, Math.ceil((bottom + base.height + 8 - (innerHeight - bounds.bottom)) / scale))}px`;
        if (document.documentElement.style.getPropertyValue('--hexmix-toolbar-clearance') !== covered) document.documentElement.style.setProperty('--hexmix-toolbar-clearance', covered);
        if (bottom + base.height > innerHeight - 8) anchor.setAttribute('data-preview-toolbar-hidden', '');
        else if (bottom > baseline + 1) anchor.style.setProperty('bottom', `${bottom}px`, 'important');
      };
      const observer = new MutationObserver(records => {
        // Measuring lays out both pages, so text that changes many times a second is followed a little later.
        if (records.every(isPageText)) textTimer ??= setTimeout(update, 500);
        else update();
      });
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'aria-hidden', 'open'] });
      const resize = new ResizeObserver(update); resize.observe(toolbar); resize.observe(child);
      document.addEventListener('scroll', update, true); document.fonts.addEventListener('loadingdone', update);
      update();
      disconnect = () => { clearTimeout(textTimer); observer.disconnect(); resize.disconnect(); document.removeEventListener('scroll', update, true); document.fonts.removeEventListener('loadingdone', update); clear(); };
    };
    child.addEventListener('load', connect); connect();
    return () => { child.removeEventListener('load', connect); disconnect(); clear(); };
  }, [frame, toolbar, source]);
}
