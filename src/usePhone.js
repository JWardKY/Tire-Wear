/* Is this a phone?
   ─────────────────────────────────────────────────────────────────
   Most of the app is drawn for an iPad or a desk. Below 640px wide — a
   phone held upright — a few things are drawn differently instead of
   squeezed: a bar of big buttons along the bottom, cards in place of
   tables, buttons the width of the screen. An iPad, even standing up,
   is 768 or wider and keeps the full layout.

   The width is the test rather than "is it a touch screen", because a
   phone on its side has room for the iPad layout and gets it. */
import { useEffect, useState } from "react";

export const PHONE_QUERY = "(max-width: 639px)";

export function useMedia(query) {
  const get = () => (typeof window !== "undefined" && window.matchMedia
    ? window.matchMedia(query).matches : false);
  const [on, setOn] = useState(get);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia(query);
    const sync = () => setOn(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, [query]);
  return on;
}

export const usePhone = () => useMedia(PHONE_QUERY);

/* Is this a touch screen — a phone or an iPad, the hands of a mechanic
   on the floor rather than a mouse at a desk? A phone or iPad gets a
   plain home screen (the clock and big buttons) in place of the shop
   dashboard's counts. A computer with a mouse keeps the dashboard, even
   one with a touch screen, since its main pointer is still the mouse. */
export const TOUCH_QUERY = "(pointer: coarse)";
export const useTouch = () => useMedia(TOUCH_QUERY);
