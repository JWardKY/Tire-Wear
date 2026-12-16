/* ── A day sheet, matched against the fleet ──────────────────────
   The reader hands back what was written on the paper. This turns each
   line into a timecard line the mechanic can check: which truck it is,
   what to charge it to, and what is wrong with it if anything.

   The rule is the one the slip reader follows: never guess a truck.
   "DT-1846" when there is no DT-1846 is a question for the mechanic, with
   the trucks it could have been, not a quiet swap to DT-1864 — a wrong
   truck that is a real truck is the misread nobody catches. The one
   exception is a bare number that only one truck carries: "1804" when the
   only 1804 is DT-1804 is the same thing written shorter.

   Nothing here touches the database or the page. */

import { squash } from "./truckRollup.js";
import { WORK_TYPES, SHOP_WORK } from "./timeData.js";

const digitsOf = (s) => squash(s).replace(/^[A-Z]+/, "");
const prefixOf = (s) => (squash(s).match(/^[A-Z]+/) || [""])[0];

/* Off by one character, or two neighbours swapped: 1846 for 1864. */
function nearMiss(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 0) return false;
  const diff = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
  if (diff.length === 1) return true;
  return diff.length === 2 && diff[1] === diff[0] + 1
    && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]];
}

const byNum = (a, b) => a.num.length - b.num.length || a.num.localeCompare(b.num);

/* Which truck a written number is.
   Returns { vehId, picks, problem }:
     vehId    the truck, when the writing says exactly one
     picks    trucks it could be, for the mechanic to tap
     problem  "" | "missing" | "unclear" | "unknown" | "several" */
export function matchUnit(written, vehicles = []) {
  const raw = String(written || "").toUpperCase().trim();
  if (!raw.replace(/[^A-Z0-9?]/g, "")) return { vehId: "", picks: [], problem: "missing" };

  /* A character the reader could not make out. */
  if (raw.includes("?")) {
    const pre = prefixOf(raw.replace(/\?/g, ""));
    const pat = raw.replace(/[^A-Z0-9?]/g, "");
    const digitsPat = pat.replace(/^[A-Z]+/, "");
    const re = new RegExp(`^${digitsPat.replace(/\?/g, "[0-9A-Z]")}$`);
    const picks = vehicles
      .filter((v) => (!pre || prefixOf(v.num) === pre) && re.test(digitsOf(v.num)))
      .sort(byNum).slice(0, 6);
    return { vehId: "", picks, problem: "unclear" };
  }

  const q = squash(raw);
  const exact = vehicles.find((v) => squash(v.num) === q);
  if (exact) return { vehId: exact.id, picks: [], problem: "" };

  const digits = /^\d+$/.test(q);
  if (digits) {
    const same = vehicles.filter((v) => digitsOf(v.num) === q).sort(byNum);
    if (same.length === 1) return { vehId: same[0].id, picks: [], problem: "" };
    if (same.length > 1) return { vehId: "", picks: same.slice(0, 6), problem: "several" };
  }

  const pre = prefixOf(q);
  const d = digitsOf(q);
  const picks = vehicles
    .filter((v) => (!pre || prefixOf(v.num) === pre) && nearMiss(d, digitsOf(v.num)))
    .sort(byNum).slice(0, 6);
  return { vehId: "", picks, problem: "unknown" };
}

/* "26-0213", "WO 26-0213" and "wo-26-0213" are the same order. */
const woKey = (s) => squash(s).replace(/^WO/, "");

export function findOrder(written, orders = []) {
  const k = woKey(written);
  if (!k) return null;
  return orders.find((o) => woKey(o.wo) === k) || null;
}

/* Shop time is words; the sheet says "parts run to Napa", the timecard
   wants one of its own list. */
export function shopWorkFor(what = "") {
  const s = String(what).toLowerCase();
  const pick = (needle) => SHOP_WORK.find((w) => w.toLowerCase().includes(needle));
  if (/part|pick ?up|napa|run to|fleetpride|advance|autozone/.test(s)) return pick("parts run");
  if (/wait/.test(s)) return pick("waiting");
  if (/clean|sweep|swept|housekeep|wash bay|trash/.test(s)) return pick("cleanup");
  if (/safety|meeting|training|class/.test(s)) return pick("safety");
  if (/yard|move|shuttle/.test(s)) return pick("yard");
  return pick("other");
}

let seq = 0;

/* Every line off the sheet, as a line the review screen can edit. */
export function reviewLines(sheet, { vehicles = [], orders = [], codes = [], shopCode = "" } = {}) {
  const byId = new Map(vehicles.map((v) => [v.id, v]));
  return (sheet?.lines || []).map((l) => {
    const key = `sheet-${++seq}`;
    const order = l.workOrder ? findOrder(l.workOrder, orders) : null;
    const base = {
      key,
      written: l.unit || "",
      hours: l.hours == null ? "" : String(l.hours),
      hoursWritten: l.hoursWritten || "",
      what: l.what || "",
      parts: l.parts || "",
      workOrder: order ? order.wo : (l.workOrder || ""),
      doubts: l.doubts || [],
      dropped: false,
    };
    if (l.shop) {
      return { ...base, shop: true, vehId: "", picks: [], problem: "",
        shopWork: shopWorkFor(l.what), costCode: shopCode, workType: "Shop time", hint: "" };
    }
    const m = matchUnit(l.unit, vehicles);
    let { vehId, picks, problem } = m;
    let hint = "";
    /* The work order is the second witness. When the number on the sheet
       is not a truck and the work order on the same line is on one, that
       truck goes first in the list — still a tap, not a swap. */
    if (order?.vehId && byId.has(order.vehId)) {
      const t = byId.get(order.vehId);
      if (!vehId) {
        picks = [t, ...picks.filter((p) => p.id !== t.id)].slice(0, 6);
        hint = `${order.wo} is on ${t.num}.`;
      } else if (vehId !== t.id) {
        hint = `${order.wo} is on ${t.num}, not ${byId.get(vehId)?.num}.`;
      }
    }
    return {
      ...base, shop: false, vehId, picks, problem, hint,
      shopWork: "",
      costCode: codes.some((c) => c.code === l.costCode) ? l.costCode : "",
      workType: WORK_TYPES.includes(l.kind) ? l.kind : "Repair",
    };
  });
}

/* What still stops a line being saved, in words for the mechanic. An
   empty list means it can go. */
export function blockers(line, vehicles = []) {
  if (line.dropped) return [];
  const out = [];
  if (!line.shop && !line.vehId) {
    const n = String(line.written || "").trim();
    out.push(line.problem === "unclear" ? "Couldn't read the truck number. Pick it."
      : line.problem === "several" ? `More than one truck is ${n}. Pick it.`
      : line.problem === "missing" ? "No truck number. Pick the truck."
      : `No truck ${n}.${line.picks?.length ? " Did you mean one of these?" : " Pick the truck."}`);
  }
  const h = Number(line.hours);
  if (!(h > 0) || h > 24) out.push("Hours are missing.");
  if (!line.costCode) out.push(line.shop ? "Pick which shop." : "Pick a cost code.");
  return out;
}

/* The timecard line a review line saves as — the same shape the
   equipment card writes, so the day reads the same either way. */
export function toEntry(line, { date, who, num = "" }) {
  const performed = [line.what, line.parts ? `Parts: ${line.parts}` : ""]
    .filter(Boolean).join(" · ");
  if (line.shop) {
    return {
      date, who, vehId: "", unitLabel: line.shopWork, where: "shop",
      hours: Number(line.hours), costCode: line.costCode, workOrder: line.workOrder || "",
      workTypes: [], workPerformed: performed, note: "From day sheet",
    };
  }
  return {
    /* The number rides along for the log sentence; a line with a truck
       stores the truck, not the label. */
    date, who, vehId: line.vehId, unitLabel: num, where: "shop",
    hours: Number(line.hours), costCode: line.costCode, workOrder: line.workOrder || "",
    workTypes: [line.workType].filter((t) => WORK_TYPES.includes(t)),
    workPerformed: performed, note: "From day sheet",
  };
}

/* Hours on the sheet, against the clock, counting what is already on
   the day. Returns a sentence, or "" when they agree. */
export function clockCheck(lines, { clockHours = 0, booked = 0 } = {}) {
  const r2 = (n) => Math.round(n * 100) / 100;
  const sheet = r2(lines.filter((l) => !l.dropped).reduce((a, l) => a + (Number(l.hours) || 0), 0));
  const clock = r2(clockHours);
  if (!clock) return { sheet, clock, diff: 0, note: "" };
  const diff = r2(clock - booked - sheet);
  const hrs = (n) => `${Math.abs(n) === 0.5 ? "Half an hour" : `${Math.abs(n)} hours`}`;
  const note = diff > 0.01 ? `${hrs(diff)} on the clock isn't on any line.`
    : diff < -0.01 ? `${hrs(diff)} more than the clock shows. Check the hours.`
    : "";
  return { sheet, clock, diff, note };
}
