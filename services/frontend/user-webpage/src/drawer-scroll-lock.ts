const mountedDrawers = new WeakMap<HTMLElement, Set<HTMLElement>>();

/** Lock for the content's actual lifetime, including exit transitions and nested drawers. */
export function drawerScrollLockRef(content: HTMLElement | null) {
  if (!content) return;
  const root = content.ownerDocument.documentElement;
  const drawers = mountedDrawers.get(root) ?? new Set<HTMLElement>();
  mountedDrawers.set(root, drawers);
  if (drawers.size === 0) {
    // The lock releases the reserved scrollbar gutter so overlays reach the window edge;
    // padding of that width keeps the page where it was. The padding goes on before the lock:
    // laid out even once without it, the wider page can get shorter, which pulls a page
    // scrolled to its end up.
    const gutter = Math.max(0, window.innerWidth - root.getBoundingClientRect().width);
    root.style.setProperty("--ui-scrollbar-gutter", `${String(gutter)}px`);
    root.setAttribute("data-drawer-scroll-lock", "");
  }
  drawers.add(content);

  return () => {
    drawers.delete(content);
    if (drawers.size === 0) {
      root.removeAttribute("data-drawer-scroll-lock");
      root.style.removeProperty("--ui-scrollbar-gutter");
      mountedDrawers.delete(root);
    }
  };
}
