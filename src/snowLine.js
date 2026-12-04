/* ── A snow removal timecard ───────────────────────────────────────
   Snow removal is its own kind of day: it starts when the call comes —
   three in the morning as often as not — it is out on the roads rather
   than in the shop, it is on the two plow trucks, and all of it charges
   to one job: 100810, Madison Co.

   So it gets its own tab, and the tab asks for exactly that: what time
   you started, and how long you were on each truck. Everything else is
   known before anybody opens it.

   What it writes is ORDINARY timecard lines — one per truck — on the
   SNOW cost code, which carries job 100810 the way the shop codes carry
   theirs. Payroll, approvals and the hours board read time entries
   already, so none of them has to learn this tab exists, and payroll
   files the hours under job 100810 with the truck as the equipment.

   The start time is the day's clock-in. A snow day usually has no punch
   at all — nobody walked past the clock at the shop at 3 a.m. — and a
   card with hours and no punch reads as a gap. So when there is no punch
   for the day the start time and the finish it adds up to go on as one.
   When there already is a punch, it is left alone: two punches for one
   day is the double punch the timecard warns about.

   Nothing here touches the database or React. */
import { atOn, HOURS_CAP } from "./shiftMath.js";

export const SNOW = {
  type: "Snow removal",
  code: "SNOW",
  job: "100810",
  place: "Madison Co.",
  /* The plow trucks. In this order on the screen. */
  units: ["DT-875", "DT-864"],
  /* Shop time on a snow day — plows on, salt loaded — is part of the
     snow job too, so it charges to 100810 like the trucks; it is filed
     as shop work at Clays Ferry rather than against a truck. */
  shop: { key: "shop", name: "Clays Ferry Shop" },
};

export const isShopLine = (vehId) => vehId === SNOW.shop.key;

export const JOB_LINE = `${SNOW.job} — ${SNOW.place} snow removal`;

export const isSnow = (e) =>
  (e?.workTypes || e?.work_types || []).some(
    (t) => String(t).trim().toLowerCase() === SNOW.type.toLowerCase());

export const snowOnly = (entries = []) => entries.filter(isSnow);

export const snowHours = (entries = []) =>
  snowOnly(entries).reduce((a, e) => a + (Number(e.hours) || 0), 0);

/* The cost code to charge, from the codes the timecard has loaded: the
   SNOW code, or failing that whichever code carries job 100810. */
export function snowCode(codes = []) {
  const live = codes.filter((c) => c.active !== false);
  return live.find((c) => c.code === SNOW.code)
    || live.find((c) => String(c.jobNumber ?? c.job_number ?? "").replace(/\.$/, "") === SNOW.job)
    || null;
}

/* The plow trucks, as the timecard knows them. A number not on the
   roster is left out rather than offered as a box that cannot save. */
export const snowTrucks = (vehicles = []) =>
  SNOW.units.map((n) => vehicles.find((v) => v.num === n)).filter(Boolean);

const num = (v) => {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

/* The trucks with hours on them, as { vehId, hours }. */
export function linesOf(s = {}) {
  return Object.entries(s.hours || {})
    .map(([vehId, h]) => ({ vehId, hours: num(h) }))
    .filter((l) => l.hours != null && !Number.isNaN(l.hours) && l.hours > 0);
}

export const totalOf = (s) =>
  Math.round(linesOf(s).reduce((a, l) => a + l.hours, 0) * 100) / 100;

const pad = (n) => String(n).padStart(2, "0");

/* "03:00" plus 8.5 hours is "11:30". Past midnight wraps, as a punch
   does: the finish belongs to the next morning. */
export function finishOf(start, hours) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(start || ""));
  if (!m || !(hours > 0)) return "";
  const mins = (Number(m[1]) * 60 + Number(m[2]) + Math.round(hours * 60)) % (24 * 60);
  return `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
}

/* "3:00 AM" — how a person says it. */
export function sayTime(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ""));
  if (!m) return "";
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/* Why this cannot go on the card yet, or "". In the order somebody fills
   it in, so the sentence names the next thing to do. */
export function whyNotReady(s = {}, { codes = [], date, nowMs = Date.now() } = {}) {
  if (!snowCode(codes))
    return `There is no snow removal cost code for job ${SNOW.job} — a supervisor adds it under Cost codes`;
  if (!/^\d{1,2}:\d{2}$/.test(String(s.start || ""))) return "Put in the time you started";
  const bad = Object.values(s.hours || {}).some((h) => {
    const n = num(h);
    return n != null && (Number.isNaN(n) || n < 0);
  });
  if (bad) return "An hours box has something in it that is not a number of hours";
  const total = totalOf(s);
  if (!total) return `Put your hours on ${SNOW.units.join(", ")} or ${SNOW.shop.name}`;
  if (total > HOURS_CAP)
    return `That is ${total} hours in one run. Past ${HOURS_CAP}, enter it as two days — `
      + "one punch cannot be longer than that";
  if (date) {
    const start = atOn(date, s.start);
    if (start && start.getTime() + total * 3600000 > nowMs + 5 * 60000)
      return `That finishes at ${sayTime(finishOf(s.start, total))}, which has not happened yet — `
        + "put it on when you are done";
  }
  return "";
}

export const ready = (s, ctx) => !whyNotReady(s, ctx);

/* What gets written: one time entry per truck, run back to back from the
   start time so each truck's stint is when it was actually on it, and
   the punch for the day — start to finish — unless there is one already.
   The caller adds the mechanic. */
export function planOf(s = {}, { date, codes = [], hasPunch = false } = {}) {
  const code = snowCode(codes);
  const lines = linesOf(s);
  const total = totalOf(s);
  let at = atOn(date, s.start);
  const note = String(s.note || "").trim().replace(/\s+/g, " ") || null;

  const entries = lines.map((l) => {
    const from = at;
    const to = new Date(from.getTime() + l.hours * 3600000);
    at = to;
    const shop = isShopLine(l.vehId);
    return {
      date,
      vehId: shop ? "" : l.vehId,
      /* The shop line has no truck; its home is the shop, named. */
      unitLabel: shop ? SNOW.shop.name : "",
      /* Out on the roads — or, for the shop line, in the shop. */
      where: shop ? "shop" : "field",
      jobLocation: shop ? `${JOB_LINE} · ${SNOW.shop.name}` : JOB_LINE,
      hours: Math.round(l.hours * 100) / 100,
      costCode: code?.code,
      workTypes: [SNOW.type],
      unitSeconds: Math.round(l.hours * 3600),
      stints: [{ start: from.toISOString(), stop: to.toISOString() }],
      note,
      workPerformed: note,
    };
  });

  return {
    entries,
    total,
    finish: finishOf(s.start, total),
    punch: hasPunch ? null : { start: s.start, stop: finishOf(s.start, total), lunch: 0 },
  };
}
