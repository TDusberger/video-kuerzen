// Kleine Helfer für das DOM (kein innerHTML).
type Eigenschaften = Record<string, string | number | boolean | undefined | ((e: never) => void)>;

/** Element mit Attributen, Klassen (class), Ereignissen (on…) und Kindern. */
export function el<K extends keyof HTMLElementTagNameMap>(name: K, eig: Eigenschaften = {}, ...kinder: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(name);
  for (const [k, w] of Object.entries(eig)) {
    if (w === undefined || w === false) continue;
    if (typeof w === "function") e.addEventListener(k.slice(2), w as EventListener);
    else e.setAttribute(k, w === true ? "" : String(w));
  }
  e.append(...kinder);
  return e;
}

export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`#${id} fehlt`);
  return e as T;
}
