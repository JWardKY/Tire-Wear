import { supabase } from "./supabase.js";

/* ── The work log ─────────────────────────────────────────────────
   Jason's rule 11, and the one table in this system that is append
   only. There is no update policy and no delete policy on tw_work_log,
   for anybody — that omission is the design, not an oversight, and the
   grants say the same thing so a policy change alone cannot undo it.

   Deleting a timecard writes a `timecard_deleted` row holding the whole
   card and a required reason. An auditor needs to see what was removed
   and why, rather than finding a gap where a day used to be.

   So: never add an update or a delete path here. If a logged line is
   wrong, the correction is another line. */

const KINDS = new Set([
  "timecard_saved", "timecard_deleted", "defect_repaired",
  "defect_reopened", "defect_closed", "pm_completed",
  "tire_reading", "tire_mounted", "tire_pulled",
  "work_order_assigned", "work_order_completed", "part_issued",
  /* Changing a work order after it was raised — its title, truck or
     priority, holding it, cancelling it, opening it again. The order
     row only ever says how it is now; this is how it got there. */
  "work_order_edited", "work_order_held", "work_order_reopened", "work_order_cancelled",
  /* Approving a card is the gate payroll runs behind, and taking an
     approval back is unwinding a sign-off on somebody's pay. Both
     belong in the one table nobody can edit. */
  "timecard_approved", "timecard_unapproved",
  /* A supervisor adding, correcting or removing a booked line on
     somebody else's day. The gap on the Timecards board could only
     ever be half fixed without these, and a supervisor changing
     another person's pay is the clearest case there is for a line in
     the table nobody can edit. The removal is logged strictly: once
     the row is gone, the reason is the only record it existed. */
  "timecard_line_added", "timecard_line_edited", "timecard_line_removed",
  /* Clocked hours are a pay figure, so a corrected punch is written
     down with who changed it and what it was before — whether that was
     the mechanic fixing their own missed punch-out or a supervisor
     fixing it for them. */
  "shift_corrected",
  /* A punch TAKEN OFF, which a correction cannot describe: the row is
     gone and nothing is left saying it was ever there. The one case
     this exists for is a second punch laid on top of a shift already
     clocked, which doubles a day and gets somebody's real hours
     deleted instead. */
  "shift_removed",
  /* A tire going on or coming off is derivable from tw_tires and shows
     in tw_work_history on its own. A CORRECTION is not: once the brand
     or the mount odometer has been overwritten there is nothing left
     saying what it used to be, and the mount odometer is what the wear
     rate and the cost per mile are measured from. */
  "tire_edited",
  /* A rotation is the same case again. tw_work_history can derive that
     a tire went on and came off, because those are dates on the row;
     it cannot derive that it spent its first four thousand miles on
     4RO, because once position is overwritten nothing knows. */
  "tire_moved",
]);

export const EVENT_LABEL = {
  timecard_saved: "Timecard saved",
  timecard_deleted: "Timecard deleted",
  defect_repaired: "Defect repaired",
  defect_reopened: "Defect reopened",
  defect_closed: "Defect closed in Motive",
  pm_completed: "PM completed",
  tire_reading: "Tread reading",
  tire_mounted: "Tire mounted",
  tire_pulled: "Tire pulled",
  tire_edited: "Tire details corrected",
  tire_moved: "Tire moved",
  timecard_approved: "Timecard approved",
  timecard_unapproved: "Approval taken back",
  timecard_line_added: "Hours added by a supervisor",
  timecard_line_edited: "Hours corrected by a supervisor",
  timecard_line_removed: "Hours removed by a supervisor",
  shift_corrected: "Punch corrected",
  shift_removed: "Punch removed",
  work_order_assigned: "Work assigned",
  work_order_completed: "Work order completed",
  work_order_edited: "Work order changed",
  work_order_held: "Work order held",
  work_order_reopened: "Work order reopened",
  work_order_cancelled: "Work order cancelled",
  part_issued: "Parts issued",
};

/* These names are also a CHECK constraint on tw_work_log.event_type,
   and the two had drifted: shift_corrected, tire_edited and tire_moved
   were allowed here and refused by the database, so every one of those
   writes failed and was swallowed by the catch below. A corrected
   punch on somebody's pay left no trace for months. The migration
   work_log_event_types_supervisor_line_edits put the lists back in
   step — add to BOTH, or the new one silently writes nothing. */

/* A log write must never take down the thing it is recording. The work
   happened; failing to note it is worth a console line, not an error in
   a mechanic's face. The one exception is a deletion, which calls
   `logStrict` — there the record IS the safeguard, so if it cannot be
   written the delete must not proceed. */
export async function log(e) {
  try {
    await logStrict(e);
  } catch (err) {
    console.warn("work log write failed:", err?.message || err);
  }
}

export async function logStrict(e) {
  if (!KINDS.has(e.type)) throw new Error(`Unknown work log event: ${e.type}`);
  if (!e.actor) throw new Error("The work log needs to know who did it.");
  if (!e.summary) throw new Error("The work log needs a summary.");
  const { error } = await supabase.from("tw_work_log").insert({
    event_type: e.type,
    mechanic_id: e.mechanicId || null,
    actor_name: e.actor,
    vehicle_id: e.vehId || null,
    unit_number: e.unit || null,
    summary: e.summary,
    detail: e.detail || {},
  });
  if (error) throw error;
}

const toRow = (r) => ({
  id: r.id,
  at: r.occurred_at,
  type: r.event_type,
  label: EVENT_LABEL[r.event_type] || r.event_type,
  mechanicId: r.mechanic_id,
  actor: r.actor_name,
  vehId: r.vehicle_id,
  unit: r.unit_number || "",
  summary: r.summary,
  detail: r.detail || {},
});

export async function listLog({ from, to, type, unit, limit = 500 } = {}) {
  let q = supabase.from("tw_work_log").select("*")
    .order("occurred_at", { ascending: false }).limit(limit);
  if (from) q = q.gte("occurred_at", `${from}T00:00:00Z`);
  if (to) q = q.lte("occurred_at", `${to}T23:59:59Z`);
  if (type) q = q.eq("event_type", type);
  if (unit) q = q.eq("unit_number", unit);
  const { data, error } = await q;
  if (error) throw error;
  return data.map(toRow);
}
