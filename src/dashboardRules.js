/* ── The Shop dashboard's counting rules ──────────────────────────
   Pure: no database here, so the rules are tested on their own
   (scripts/test-dashboard.mjs). dashboardData.js fetches and calls
   these. See there for which page each count matches. */

import { boardProgram, greaseProgram } from "./pmFromCard.js";

const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();

/* ── Archived from Waiting on Motive ──────────────────────────────
   A repair that has sat more than 30 days without Motive closing it is
   not going to be closed by anybody looking at this list, so it comes
   off the list and out of its counts. Nothing about the defect changes:
   it is still repaired, the send to Motive still runs, a Motive sync
   still closes it, and it can still be reopened from the Archived
   section at the bottom of the page. Shared here so the page, the menu
   badge and the dashboard card cannot disagree about which ones. */
export const ARCHIVE_AFTER_DAYS = 30;

export function archivedWait(d, now = Date.now()) {
  if (d?.state !== "repaired") return false;
  const at = Date.parse(d.repairedAt ?? d.repaired_at ?? "");
  /* Whole days, the same count the card shows as "N days waiting on
     Motive", so a card reading 30 days is never the one archived. */
  return Number.isFinite(at) && Math.floor((now - at) / DAY) > ARCHIVE_AFTER_DAYS;
}

export function shopCounts({
  defects = [], orders = [], pmDue = [], pmPrograms = [], tires = [], wear = [], settings = {},
  parts = [], onClock = [], now = Date.now(), who = "",
} = {}) {
  const live = defects.filter((d) => d.state !== "closed");
  const open = live.filter((d) => d.state !== "repaired");
  const woLive = orders.filter((w) => w.state === "open" || w.state === "in progress");

  const pullSteer = Number(settings.pull_steer_32nds ?? 6);
  const pullOther = Number(settings.pull_other_32nds ?? 4);
  const depthOf = new Map(wear.map((w) => [w.tire_id, w.last_depth == null ? null : Number(w.last_depth)]));
  const onTruck = tires.filter((t) => !t.removed_date);
  const atPull = onTruck.filter((t) => {
    const d = depthOf.get(t.id);
    if (d == null) return false;
    return d <= (/^1[LR]$/.test(t.position || "") ? pullSteer : pullOther);
  });
  /* PM → Due is the one service boardProgram picks (the 15K), so the
     card counts that program's rows and nothing else. */
  const pmMain = boardProgram(pmPrograms);
  const pmRows = pmMain ? pmDue.filter((p) => p.program_id === pmMain.id) : [];
  /* …and the grease, the second board on that page, counted the same way. */
  const grease = greaseProgram(pmPrograms);
  const greaseRows = grease ? pmDue.filter((p) => p.program_id === grease.id) : [];
  const monthAgo = iso(now - 30 * DAY).slice(0, 10);
  const weekAgo = iso(now - 7 * DAY);

  return {
    openDefects: open.length,
    majorDefects: open.filter((d) => d.safety === "unsafe").length,
    waitingMotive: live.filter((d) => d.state === "repaired" && !archivedWait(d, now)).length,
    woOpen: woLive.length,
    woHold: woLive.filter((w) => w.hold_reason).length,
    woDoneWeek: orders.filter((w) => w.state === "done" && w.completed_at && w.completed_at >= weekAgo).length,
    pmName: pmMain?.name || null,
    pmOver: pmRows.filter((p) => p.level === "over").length,
    pmSoon: pmRows.filter((p) => p.level === "soon").length,
    greaseName: grease?.name || null,
    greaseOver: greaseRows.filter((p) => p.level === "over").length,
    greaseSoon: greaseRows.filter((p) => p.level === "soon").length,
    tiresAtPull: atPull.length,
    tiresPulledMonth: tires.filter((t) => t.removed_date && t.removed_date >= monthAgo).length,
    partsReorder: parts.filter((p) => p.stock_state === "low" || p.stock_state === "out").length,
    onClock: onClock.length,
    /* When the person using this punched in, or null: the phone's home
       screen says "on the clock since…" or offers Clock in. */
    meSince: (who && onClock.find((r) => r.mechanic_email
      && r.mechanic_email.toLowerCase() === String(who).toLowerCase())?.started_at) || null,
  };
}

/* What the dashboard's activity list shows: the work on the trucks.

   Not timecards, punches or approvals. Those are pay records, and the
   only place they are listed is Supervisor → Work log, behind its PIN;
   the dashboard is open to everybody, so it must not become a way
   round that. */
export const SHOP_EVENTS = [
  "defect_repaired", "defect_reopened", "defect_closed", "defect_resolved_in_motive",
  "pm_completed",
  "tire_mounted", "tire_pulled", "tire_moved",
  "work_order_assigned", "work_order_completed", "work_order_held",
  "work_order_reopened", "work_order_cancelled",
  "part_issued",
];

const KIND = (type) => (
  type.startsWith("defect") ? "Defect"
  : type.startsWith("work_order") ? "Work order"
  : type.startsWith("tire") ? "Tires"
  : type === "pm_completed" ? "PM"
  : type === "part_issued" ? "Parts"
  : "Shop");

export function activityRow(r = {}, labels = {}) {
  return {
    id: r.id,
    at: r.occurred_at,
    type: r.event_type,
    kind: KIND(String(r.event_type || "")),
    label: labels[r.event_type] || (r.event_type === "defect_resolved_in_motive"
      ? "Updated in Motive" : r.event_type),
    summary: r.summary || "",
    unit: r.unit_number || "",
    by: r.actor_name || "",
  };
}

