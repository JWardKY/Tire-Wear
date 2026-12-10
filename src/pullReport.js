/* ── Why tires came off ───────────────────────────────────────────
   Every tire that has been pulled, and the reason written down when it
   was. The question the report answers is the one somebody asks in a
   tire meeting: are we wearing tires out, or are we losing them?

   A tire that wore out did its job. A tire that blew, took a road
   hazard, cut a sidewall or lost its cap stopped early, and the tread
   still on it when it came off is money that went in the scrap pile.
   That figure is worked out here where the tire has what it needs —
   a price, the depth it went on at, and a depth near the end — and
   left out, and counted as left out, where it does not.

   Pure: nothing here reads or writes the database. */

import { isFailure } from "./pullReason.js";

export const NOT_RECORDED = "Not recorded";

const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v))
  ? null : Number(v));
const day = (v) => String(v || "").slice(0, 10);

/* The tread that was still usable when it came off, as money: what was
   paid, times the share of the usable tread (mount depth down to the
   pull depth) that was left. A tire pulled at or below its pull depth
   threw nothing away. */
export function unusedValue(t = {}, s = {}) {
  const cost = num(t.cost), on = num(t.newDepth), pull = num(s.pull), left = num(s.depth);
  if (cost == null || on == null || pull == null || left == null) return null;
  const usable = on - pull;
  if (!(usable > 0)) return null;
  const share = Math.min(1, Math.max(0, (left - pull) / usable));
  return Math.round(cost * share * 100) / 100;
}

/* One line per pulled tire, filtered. `roleOf(t)` and `groupOf(t)` are
   handed in so this stays free of the truck configuration tables. */
export function pulledRows(tires = [], {
  stats = {}, from = "", to = "", group = "all", reason = "all",
  roleOf = () => "", groupOf = () => "",
} = {}) {
  return tires
    .filter((t) => t.offDate)
    .filter((t) => (!from || day(t.offDate) >= from) && (!to || day(t.offDate) <= to))
    .filter((t) => group === "all" || groupOf(t) === group)
    .map((t) => {
      const s = stats[t.id] || {};
      const why = String(t.offReason || "").trim() || NOT_RECORDED;
      const on = num(t.onOdo), off = num(t.offOdo);
      const failure = isFailure(why);
      return {
        id: t.id,
        date: day(t.offDate),
        veh: t.veh || "",
        pos: t.pos || "",
        role: roleOf(t) || "Unknown",
        brand: t.brand || "Unbranded",
        model: t.model || "",
        type: t.type || "",
        caps: t.caps ?? null,
        reason: why,
        failure,
        miles: on != null && off != null && off >= on ? off - on : null,
        left: num(s.depth),
        lost: failure ? unusedValue(t, s) : null,
        cost: num(t.cost),
        notes: t.notes || "",
      };
    })
    .filter((r) => reason === "all" || r.reason === reason)
    .sort((a, b) => b.date.localeCompare(a.date) || a.veh.localeCompare(b.veh)
      || a.pos.localeCompare(b.pos));
}

const avg = (xs) => {
  const v = xs.filter((x) => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const sum = (xs) => xs.filter((x) => x != null).reduce((a, b) => a + b, 0);

/* Rows grouped by a key, biggest first, with what each group needs. */
export function tally(rows = [], keyFn = (r) => r.reason) {
  const m = new Map();
  rows.forEach((r) => {
    const k = keyFn(r) || "Unknown";
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  });
  const total = rows.length || 1;
  return [...m.entries()]
    .map(([name, rs]) => ({
      name,
      n: rs.length,
      pct: Math.round((rs.length / total) * 100),
      failures: rs.filter((r) => r.failure).length,
      retreads: rs.filter((r) => r.type === "retread").length,
      avgMiles: avg(rs.map((r) => r.miles)),
      avgLeft: avg(rs.map((r) => r.left)),
      lost: sum(rs.map((r) => r.lost)),
      failure: rs.every((r) => r.failure),
    }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}

/* The figures for the top of the report. */
export function summary(rows = []) {
  const failures = rows.filter((r) => r.failure);
  const priced = failures.filter((r) => r.lost != null);
  return {
    total: rows.length,
    failures: failures.length,
    failurePct: rows.length ? Math.round((failures.length / rows.length) * 100) : 0,
    notRecorded: rows.filter((r) => r.reason === NOT_RECORDED).length,
    lost: sum(priced.map((r) => r.lost)),
    lostCounted: priced.length,
    lostMissing: failures.length - priced.length,
    trucks: new Set(rows.map((r) => r.veh)).size,
  };
}

/* Spreadsheet rows, header first. */
export function csvOf(rows = []) {
  return [
    ["Date off", "Truck", "Position", "Axle", "Brand", "Model", "Type", "Caps", "Reason",
      "Early failure", "Miles run", "Last tread (32nds)", "Unused tread $", "Tire cost", "Notes"],
    ...rows.map((r) => [r.date, r.veh, r.pos, r.role, r.brand, r.model, r.type,
      r.caps ?? "", r.reason, r.failure ? "yes" : "no", r.miles ?? "", r.left ?? "",
      r.lost ?? "", r.cost ?? "", r.notes]),
  ];
}
