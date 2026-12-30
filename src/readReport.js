/* ── When each truck's tires were last read ───────────────────────
   One line per truck: the last day somebody gauged its tires, how many
   of its tires they got to, who did it, and the lowest tread they found.
   Newest first, so the trucks nobody has been round in a while sink to
   the bottom, and the ones never read at all sit under them.

   A "check" is every reading on one truck on one day. A tire is counted
   on the truck it is on in the app, removed tires included: a reading
   taken before a tire came off was still taken on that truck.

   Pure: nothing here reads or writes the database. */

import { displayName } from "./names.js";

const DAY = 86400000;
const day = (v) => String(v || "").slice(0, 10);

/* Days between a yyyy-mm-dd and today, counted in whole calendar days. */
export function daysSince(iso, today) {
  if (!iso || !today) return null;
  const a = Date.parse(`${day(iso)}T00:00:00Z`), b = Date.parse(`${day(today)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.round((b - a) / DAY));
}

/* The age bands the page colours by. */
export function ageBand(days) {
  if (days == null) return "never";
  if (days <= 30) return "fresh";
  if (days <= 60) return "due";
  return "late";
}

/* Every check on every truck, newest first. */
export function checksByTruck(tires = [], readings = []) {
  const tireById = new Map(tires.map((t) => [t.id, t]));
  const byTruck = new Map();
  for (const r of readings) {
    const t = tireById.get(r.tire);
    if (!t || !t.veh || !r.date) continue;
    const key = `${t.veh}|${day(r.date)}`;
    let c = byTruck.get(t.veh);
    if (!c) byTruck.set(t.veh, (c = new Map()));
    let v = c.get(key);
    if (!v) c.set(key, (v = { date: day(r.date), tires: new Map(), by: new Set(), odo: null }));
    /* One tire read twice on one day counts once, at its later reading. */
    const prev = v.tires.get(t.id);
    if (!prev || Number(r.odo) >= Number(prev.odo)) v.tires.set(t.id, { pos: t.pos, d: Number(r.d), odo: r.odo });
    const who = displayName(r.by);
    if (who) v.by.add(who);
    if (r.odo != null && (v.odo == null || Number(r.odo) > v.odo)) v.odo = Number(r.odo);
  }
  const out = new Map();
  for (const [veh, m] of byTruck) {
    out.set(veh, [...m.values()]
      .map((v) => {
        const read = [...v.tires.values()].sort((a, b) => posOrder(a.pos) - posOrder(b.pos) || String(a.pos).localeCompare(String(b.pos)));
        const low = read.reduce((m2, x) => (Number.isFinite(x.d) && (!m2 || x.d < m2.d) ? x : m2), null);
        return { date: v.date, count: read.length, read, by: [...v.by].sort(), odo: v.odo,
          low: low ? { pos: low.pos, d: low.d } : null };
      })
      .sort((a, b) => b.date.localeCompare(a.date)));
  }
  return out;
}

/* Steers first, then by axle number, left before right, outer before inner. */
function posOrder(pos) {
  const m = /^(\d+)([LR])([OI])?$/.exec(String(pos || ""));
  if (!m) return 999;
  return Number(m[1]) * 10 + (m[2] === "L" ? 0 : 4) + (m[3] === "I" ? 1 : 0);
}

/* One row per truck in `fleet` (each { num, div }), newest check first,
   never-read trucks last in truck order. */
export function truckRows(fleet = [], tires = [], readings = [], { today, q = "", group = "all", groupOf = () => "" } = {}) {
  const checks = checksByTruck(tires, readings);
  const onNow = new Map();
  for (const t of tires) if (t.veh && !t.offDate) onNow.set(t.veh, (onNow.get(t.veh) || 0) + 1);
  const s = String(q || "").trim().toLowerCase();
  return fleet
    .filter((v) => group === "all" || groupOf(v.div) === group)
    .filter((v) => !s || String(v.num).toLowerCase().includes(s))
    .map((v) => {
      const list = checks.get(v.num) || [];
      const last = list[0] || null;
      const days = last ? daysSince(last.date, today) : null;
      return { veh: v.num, div: v.div || "", onTruck: onNow.get(v.num) || 0, checks: list, last,
        days, band: ageBand(days) };
    })
    .sort((a, b) => (a.last && b.last ? b.last.date.localeCompare(a.last.date) || a.veh.localeCompare(b.veh, undefined, { numeric: true })
      : a.last ? -1 : b.last ? 1 : a.veh.localeCompare(b.veh, undefined, { numeric: true })));
}

/* The four counts across the top. */
export function readSummary(rows = []) {
  const n = (b) => rows.filter((r) => r.band === b).length;
  return { trucks: rows.length, fresh: n("fresh"), due: n("due"), late: n("late"), never: n("never") };
}

/* Every check on its own line, for the spreadsheet. */
export function readsCsv(rows = []) {
  const out = [["Truck", "Date read", "Days ago", "Tires read", "Tires on truck", "Read by", "Lowest tread (32nds)", "Lowest at", "Odometer"]];
  for (const r of rows) {
    if (!r.checks.length) { out.push([r.veh, "Never read", "", 0, r.onTruck, "", "", "", ""]); continue; }
    r.checks.forEach((c, i) => out.push([r.veh, c.date, i === 0 ? r.days : "", c.count, r.onTruck,
      c.by.join("; "), c.low ? c.low.d : "", c.low ? c.low.pos : "", c.odo ?? ""]));
  }
  return out;
}
