import { browser } from 'wxt/browser';

export type FillRoot = Document | ShadowRoot;

function shadowRoot(element: Element): ShadowRoot | null {
  if (element.shadowRoot) return element.shadowRoot;
  return element instanceof HTMLElement && element.localName.includes('-')
    ? browser.dom?.openOrClosedShadowRoot?.(element) ?? null : null;
}

export function fillRoots(): FillRoot[] {
  const roots: FillRoot[] = [document];
  for (const root of roots) {
    for (const element of root.querySelectorAll('*')) {
      const shadow = shadowRoot(element);
      if (shadow) roots.push(shadow);
    }
  }
  return roots;
}

export function activeInput(): HTMLInputElement | undefined {
  let element = document.activeElement;
  while (element && !(element instanceof HTMLInputElement)) element = shadowRoot(element)?.activeElement ?? null;
  return element ?? undefined;
}

export function eventField(event: Event): HTMLInputElement | undefined {
  const path = event.composedPath();
  if (path[0] instanceof HTMLInputElement) return path[0];
  const active = activeInput();
  const root = active?.getRootNode();
  return root instanceof ShadowRoot && path.includes(root.host) ? active : undefined;
}
