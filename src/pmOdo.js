/* ── Is that odometer right? ──────────────────────────────────────
   DT-873 had its 15K service on 11/19 and the PM board said it was
   86,000 miles overdue. The service was recorded; the odometer was typed
   283,625 when the truck read 383,625. One digit made a fresh service
   look a hundred thousand miles old, and nothing on the screen said so.
   DT-870's grease had the same slip a month earlier.

   Motive already knows what every truck reads, so the number typed is
   checked against it. Blank is fine — Motive's reading is used. Close
   is fine — the dash and Motive disagree by a few hundred miles on a
   normal day. Far off has to be fixed or confirmed before it saves.

   No database, no React: the card and the PM dialog both use this, and
   cardReady.js uses it to say why a card will not save. */

/* A truck does not run 2,500 miles between Motive's reading and the
   mechanic looking at the dash. The two slips found were 100,000 out. */
export const FAR_MILES = 2500;

const num = (v) => {
  if (v === "" || v == null) return null;
  const n = Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

const nf = (n) => Number(n).toLocaleString("en-US");

/* typed: what is in the box. motive: Motive's reading for that truck
   on (or near) that day, or null when there is none.
     blank    nothing typed — Motive's number will be used if there is one
     nomotive typed, nothing to check it against
     ok       typed and within FAR_MILES of Motive
     far      typed and more than FAR_MILES out */
export function checkOdo(typed, motive) {
  const t = num(typed);
  const m = num(motive);
  if (t == null) return { state: "blank", motive: m, diff: null };
  if (m == null) return { state: "nomotive", motive: null, diff: null };
  const diff = t - m;
  return { state: Math.abs(diff) > FAR_MILES ? "far" : "ok", motive: m, diff };
}

/* The sentence under the box when it is far out. */
export function sayFar(typed, motive) {
  const r = checkOdo(typed, motive);
  if (r.state !== "far") return "";
  const by = nf(Math.abs(r.diff));
  return `Motive reads ${nf(r.motive)}. ${nf(num(typed))} is ${by} miles `
    + `${r.diff < 0 ? "less" : "more"} — check the number on the dash.`;
}

/* A far-off number the mechanic has looked at and stands by. Keyed on
   the number itself, so changing it after confirming asks again. */
export const confirmed = (typed, okFor) =>
  okFor != null && okFor !== "" && String(okFor) === String(num(typed));

/* Whether a PM odometer stops the save: far off and not stood by. */
export const blocksSave = (typed, motive, okFor) =>
  checkOdo(typed, motive).state === "far" && !confirmed(typed, okFor);

/* What gets written: what was typed, or Motive's reading if nothing was. */
export function odoToSave(typed, motive) {
  const t = num(typed);
  return t != null ? t : num(motive);
}
