import { supabase } from "./supabase.js";
import { fetchAll, logOdometer } from "./data.js";

/* Defects and preventive maintenance. Kept apart from data.js, which is
   the tire section's, so the two can be read and changed independently.
   Same rule though: this is the only file here that knows SQL exists. */

function check({ error }) {
  if (error) throw error;
}

const nowISO = () => new Date().toISOString();

/* ── Vehicles, for the pickers ─────────────────────────────────── */

export async function listVehicles() {
  const rows = await fetchAll("tw_vehicles", "id,number,make,model,division,active", "number");
  return rows
    .filter((r) => r.active)
    .map((r) => ({
      id: r.id, num: r.number, make: r.make || "", model: r.model || "", div: r.division,
    }));
}

/* ── Defects ───────────────────────────────────────────────────── */

const toDefect = (r) => ({
  id: r.id,
  key: r.defect_key,
  vehId: r.vehicle_id,
  unit: r.unit_number,
  category: r.category || "",
  note: r.note || "",
  driver: r.driver || "",
  location: r.location || "",
  severity: r.severity,
  safety: r.safety,
  firstReported: r.first_reported,
  lastReported: r.last_reported,
  count: r.report_count,
  source: r.source,
  state: r.state,
  claimedBy: r.claimed_by || "",
  claimedAt: r.claimed_at,
  priority: r.priority || "",
  workOrder: r.work_order || "",
  repairedBy: r.repaired_by || "",
  repairedAt: r.repaired_at,
  repairNote: r.repair_note || "",
  repairHours: r.repair_hours == null ? null : Number(r.repair_hours),
  closedAt: r.closed_at,
  /* From the driver's DVIR, filled in by the hourly photo job. */
  photoPath: r.photo_path || "",
  odometer: r.odometer == null ? null : Number(r.odometer),
  inspectionType: r.inspection_type || "",
  photoChecked: !!r.photo_checked_at,
});

/* The defect a work order was raised from, by its key. Null when the
   order did not come from a defect, or the defect is gone. */
export async function defectByKey(key) {
  if (!key) return null;
  const { data, error } = await supabase.from("tw_defects").select("*")
    .eq("defect_key", key).maybeSingle();
  if (error) throw error;
  return data ? toDefect(data) : null;
}

/* Links to DVIR photos, an hour each. The bucket is not public, so a
   photo is not sitting at an address anybody could guess. One request
   for the whole board rather than one per row. */
export async function dvirPhotoLinks(paths = []) {
  const want = [...new Set(paths.filter(Boolean))];
  const out = new Map();
  if (!want.length) return out;
  const { data, error } = await supabase.storage.from("dvir-photos").createSignedUrls(want, 3600);
  if (error) throw error;
  for (const r of data || []) if (r.signedUrl && !r.error) out.set(r.path, r.signedUrl);
  return out;
}

export async function listDefects() {
  const rows = await fetchAll("tw_defects", "*");
  return rows.map(toDefect);
}

/* A defect the shop found itself. Motive-sourced ones arrive through the
   sync with their own key; this one gets a key that no sync will ever
   match, so reconciling against Motive can never close it by accident. */
export async function addDefect(d, who) {
  const key = `manual:${d.unit}:${Date.now().toString(36)}`;
  check(
    await supabase.from("tw_defects").insert({
      defect_key: key,
      vehicle_id: d.vehId || null,
      unit_number: d.unit,
      category: d.category || null,
      note: d.note || null,
      driver: d.driver || null,
      location: d.location || null,
      severity: d.severity || "minor",
      safety: d.safety || "safe",
      first_reported: d.date,
      last_reported: d.date,
      source: "manual",
      state: "open",
      created_by: who,
    })
  );
}

export async function claimDefect(id, who) {
  check(
    await supabase.from("tw_defects")
      .update({ state: "claimed", claimed_by: who, claimed_at: nowISO(), updated_at: nowISO() })
      .eq("id", id)
  );
}

export async function releaseDefect(id) {
  check(
    await supabase.from("tw_defects")
      .update({ state: "open", claimed_by: null, claimed_at: null, updated_at: nowISO() })
      .eq("id", id)
  );
}

/* Motive is the DOT record, and a defect the shop has fixed should not
   sit "open" on it. The function reads the repair back out of the
   database itself — nothing about which defect, whose name, or what note
   is sent from here, because this call goes out over a public URL.
   Fire and forget: the repair is already saved, and the nightly sweep
   retries anything that does not land. */
function nudgeMotiveResolve() {
  try {
    fetch("/.netlify/functions/motive-resolve", { method: "POST" }).catch(() => {});
  } catch { /* no fetch, or running under a test harness */ }
}

export async function repairDefect(id, r, who) {
  check(
    await supabase.from("tw_defects")
      .update({
        state: "repaired",
        repaired_by: who,
        repaired_at: nowISO(),
        repair_note: r.note || null,
        repair_hours: r.hours == null || r.hours === "" ? null : Number(r.hours),
        work_order: r.workOrder || null,
        updated_at: nowISO(),
      })
      .eq("id", id)
  );
  nudgeMotiveResolve();
}

/* Back to open, and the repair details go with it — leaving a repaired_by
   on a defect that is not repaired would be a lie in the record. */
/* Reopening a closed defect is deliberately not offered. Motive is the
   DOT record: if a fault is back, it comes back through a sync as a new
   defect with its own key, which is the honest thing for an auditor to
   read. This only puts a repaired one back on the queue. */
export async function reopenDefect(id) {
  check(
    await supabase.from("tw_defects")
      .update({
        state: "open",
        repaired_by: null, repaired_at: null, repair_note: null, repair_hours: null,
        claimed_by: null, claimed_at: null,
        updated_at: nowISO(),
      })
      .eq("id", id)
      /* Never a closed one — see above. */
      .neq("state", "closed")
  );
  /* The same nudge, because reopening is the direction that matters
     most: if we have already told Motive this was repaired, that claim
     has to be withdrawn. The write-back works out which way to go by
     comparing what we hold against what Motive was last told. */
  nudgeMotiveResolve();
}

/* What Motive has been told, per defect. Read-only, and only used to
   show it — nothing in the app decides anything from this. */
export async function listDefectDvirs() {
  const rows = await fetchAll(
    "tw_defect_dvirs",
    "defect_id,log_id,sent_status,sent_at,sent_by,attempts,last_error"
  );
  const byDefect = new Map();
  for (const r of rows) {
    if (!byDefect.has(r.defect_id))
      byDefect.set(r.defect_id, { total: 0, sent: 0, failed: 0, error: "", by: "", at: null });
    const d = byDefect.get(r.defect_id);
    d.total += 1;
    if (r.sent_status === "repaired") {
      d.sent += 1;
      d.by = d.by || r.sent_by || "";
      if (!d.at || r.sent_at > d.at) d.at = r.sent_at;
    }
    if (r.attempts >= 3 && r.sent_status !== "repaired") {
      d.failed += 1;
      d.error = d.error || r.last_error || "";
    }
  }
  return byDefect;
}

export async function setDefectPriority(id, priority) {
  check(
    await supabase.from("tw_defects")
      .update({ priority: priority || null, updated_at: nowISO() })
      .eq("id", id)
  );
}

/* ── Preventive maintenance ────────────────────────────────────── */

const toProgram = (r) => ({
  id: r.id,
  name: r.name,
  category: r.category || "",
  miles: r.interval_miles,
  months: r.interval_months,
  leadMiles: r.lead_miles,
  leadDays: r.lead_days,
  estHours: r.est_hours == null ? null : Number(r.est_hours),
  appliesTo: r.applies_to || "",
  active: r.active,
  sort: r.sort_order,
});

export async function listPrograms() {
  const rows = await fetchAll("tw_pm_programs", "*", "sort_order");
  return rows.map(toProgram);
}

export async function setProgramActive(id, active) {
  check(await supabase.from("tw_pm_programs").update({ active }).eq("id", id));
}

/* A service the shop wants tracked. Blank numbers are null, not zero —
   the database says an interval has to be positive, and a program with
   "every 0 miles" would be due on every truck forever. */
const programRow = (p) => ({
  name: p.name.trim(),
  category: p.category?.trim() || null,
  interval_miles: num(p.miles),
  interval_months: num(p.months),
  lead_miles: num(p.leadMiles),
  lead_days: num(p.leadDays),
  est_hours: num(p.estHours),
  /* null means every unit. The due view matches this against a truck's
     division, so it is the one field that decides which trucks a new
     service lands on. */
  applies_to: p.appliesTo || null,
});

const num = (v) => (v === "" || v == null || Number.isNaN(Number(v)) ? null : Number(v));

export async function addProgram(p) {
  /* Sorted to the end rather than into the middle: the order on that
     screen is the shop's, and a new service has not earned a place in
     it yet. */
  const { data, error } = await supabase.from("tw_pm_programs")
    .select("sort_order").order("sort_order", { ascending: false }).limit(1);
  if (error) throw error;
  const next = (data?.[0]?.sort_order ?? 0) + 10;
  check(await supabase.from("tw_pm_programs").insert({ ...programRow(p), sort_order: next }));
}

export async function updateProgram(id, p) {
  check(await supabase.from("tw_pm_programs").update(programRow(p)).eq("id", id));
}

const toDue = (r) => ({
  vehId: r.vehicle_id,
  truck: r.truck,
  div: r.division,
  programId: r.program_id,
  program: r.program,
  category: r.category || "",
  miles: r.interval_miles,
  months: r.interval_months,
  leadMiles: r.lead_miles,
  leadDays: r.lead_days,
  estHours: r.est_hours == null ? null : Number(r.est_hours),
  lastDate: r.last_date,
  lastOdo: r.last_odometer,
  lastEngineHours: r.last_engine_hours == null ? null : Number(r.last_engine_hours),
  lastBy: r.last_by || "",
  odo: r.current_odometer,
  odoDate: r.odometer_date,
  dueAtOdo: r.due_at_odometer,
  milesLeft: r.miles_remaining,
  dueDate: r.due_date,
  daysLeft: r.days_remaining,
  level: r.level,
});

/* The board only ever wants what is actually due. There are twelve
   programs against 134 trucks, so pulling the whole view every time
   would be 1,600 rows to render a list of a dozen. */
export async function listPmDue(levels = ["over", "soon"]) {
  const rows = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("tw_pm_due")
      .select("*")
      .in("level", levels)
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) break;
  }
  return rows.map(toDue);
}

/* Everything for one truck, including what is not due yet — this is the
   view you want when a truck is in the shop and you are deciding what
   else to do while it is on the rack. */
export async function listPmForVehicle(vehicleId) {
  const { data, error } = await supabase
    .from("tw_pm_due")
    .select("*")
    .eq("vehicle_id", vehicleId);
  if (error) throw error;
  return data.map(toDue);
}

/* Every truck's row for one service, whatever its level — the Due page
   is one service now, so it can afford the whole list (a row per unit,
   under three hundred) and show what is coming as well as what is due. */
export async function listPmDueFor(programId) {
  const rows = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("tw_pm_due")
      .select("*")
      .eq("program_id", programId)
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) break;
  }
  return rows.map(toDue);
}

export async function pmLevelCounts() {
  const levels = ["over", "soon", "ok", "nobaseline"];
  const out = {};
  await Promise.all(
    levels.map(async (l) => {
      const { count, error } = await supabase
        .from("tw_pm_due")
        .select("*", { count: "exact", head: true })
        .eq("level", l);
      if (error) throw error;
      out[l] = count || 0;
    })
  );
  return out;
}

export async function recordService(s, who) {
  /* Blank takes Motive's reading for that day, for the reason given on
     recordServicesFromCard below. */
  const typed = s.odo === "" || s.odo == null ? null : Number(String(s.odo).replace(/,/g, ""));
  const odo = typed != null ? typed : ((await meterOn(s.vehId, s.date))?.odo ?? null);
  check(
    await supabase.from("tw_pm_completions").insert({
      vehicle_id: s.vehId,
      program_id: s.programId,
      done_date: s.date,
      done_odometer: odo,
      done_by: who,
      /* Two different numbers that both read as "hours". This one is
         how long the job took; engine_hours is what the dash said. */
      hours: s.hours === "" || s.hours == null ? null : Number(s.hours),
      engine_hours: s.engineHours === "" || s.engineHours == null
        ? null : Number(s.engineHours),
      note: s.note || null,
    })
  );
}

/* ── A PM recorded off the timecard ────────────────────────────────
   A mechanic who ticks PM SERVICE on a unit has done a PM, and until
   now that tick was a label on the hours and nothing more: the truck
   still read "no baseline" and the service still never came due. The
   two things a completion needs that a timecard never asked for are
   which service and what the odometer said, so the card now asks for
   both, and this writes them.

   More than one service in one go is the normal case, not the edge —
   oil, fuel filters and a chassis lube on the same truck in the same
   hour is one card and three completions.

   The odometer is logged against the truck as well as against each
   completion. A mechanic standing at the dash reading the number is the
   best meter reading the system is going to get, and throwing it away
   after using it once would be daft. */
/* ── What Motive said the truck read that day ──────────────────────
   The reading the odometer box is checked against, and the one used
   when the box is left blank. Motive's own readings first; a reading a
   mechanic typed is only used when Motive has nothing near the date,
   because a typed one is exactly what is being checked. A week either
   side, nearest first — further out than that and the truck has run too
   far for it to mean anything. */
export async function meterOn(vehId, date) {
  if (!vehId || !date) return null;
  const day = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400000)
    .toISOString().slice(0, 10);
  const { data, error } = await supabase.from("tw_odometer_log")
    .select("reading_date,odometer,source")
    .eq("vehicle_id", vehId)
    .gte("reading_date", day(date, -7))
    .lte("reading_date", day(date, 2));
  if (error) throw error;
  const gap = (r) => Math.abs(Date.parse(r.reading_date) - Date.parse(date));
  const best = (data || [])
    .filter((r) => r.odometer != null)
    .sort((a, b) => (a.source === "manual") - (b.source === "manual") || gap(a) - gap(b))[0];
  return best ? { odo: Number(best.odometer), date: best.reading_date, source: best.source } : null;
}

export async function recordServicesFromCard(
  { vehId, programIds, date, odo, engineHours, hours, note }, who
) {
  const ids = [...new Set((programIds || []).filter(Boolean))];
  if (!vehId || !ids.length) return [];

  /* Left blank, the service still gets a mileage: Motive's for that day.
     Without one a mileage service can only ever come due by date, and
     seven of the services already on the board were stuck like that. */
  const typed = odo === "" || odo == null ? null : Number(String(odo).replace(/,/g, ""));
  const motive = (await meterOn(vehId, date))?.odo ?? null;
  const odoNum = typed != null ? typed : motive;
  /* The new records come back, so photos taken with the PM can be
     attached to them. */
  const made = await supabase.from("tw_pm_completions").insert(ids.map((programId) => ({
      vehicle_id: vehId,
      program_id: programId,
      done_date: date,
      done_odometer: odoNum,
      engine_hours: engineHours === "" || engineHours == null
        ? null : Number(engineHours),
      /* The hours on the card are the labour on the truck. Splitting
         them across several services would invent numbers nobody
         measured, so each completion carries the same figure and the
         note says it covered more than one. */
      hours: hours === "" || hours == null ? null : Number(hours),
      done_by: who,
      note: [note, ids.length > 1 ? `one of ${ids.length} services done together` : null]
        .filter(Boolean).join(" · ") || null,
    }))).select("id");
  check(made);

  /* Only a number somebody read off the dash goes into the log, and
     only when it says something Motive did not. Motive's own reading
     written back as a "manual" one — which is what "Use 383,425" puts in
     the box — would be a copy of a row the log already has. */
  if (typed != null && typed !== motive) await logOdometer(vehId, date, typed, who);
  return (made.data || []).map((r) => r.id);
}

export async function listCompletions(vehicleId, programId) {
  const { data, error } = await supabase
    .from("tw_pm_completions")
    .select("*")
    .eq("vehicle_id", vehicleId)
    .eq("program_id", programId)
    .order("done_date", { ascending: false });
  if (error) throw error;
  return data.map((r) => ({
    id: r.id,
    date: r.done_date,
    odo: r.done_odometer,
    by: r.done_by || "",
    hours: r.hours == null ? null : Number(r.hours),
    engineHours: r.engine_hours == null ? null : Number(r.engine_hours),
    note: r.note || "",
  }));
}

/* ── Every service that has been done ──────────────────────────────
   listCompletions answers "this truck, this service". This answers
   "what has the shop actually done", which is the question the history
   tab exists for, and it is a different read: across every truck and
   every program, newest first.

   Two plain reads and a join in memory rather than an embedded select,
   the same shape used everywhere else here. The vehicle and the program
   are read whole because a completion on a truck that has since gone
   off the roster, or a service since turned off, still happened and
   still has to render. */
export async function pmHistory({ from, to, vehId, programId } = {}) {
  let q = supabase.from("tw_pm_completions")
    .select("id,vehicle_id,program_id,done_date,done_odometer,engine_hours,hours,done_by,note,created_at")
    .order("done_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(2000);
  if (from) q = q.gte("done_date", from);
  if (to) q = q.lte("done_date", to);
  if (vehId && vehId !== "all") q = q.eq("vehicle_id", vehId);
  if (programId && programId !== "all") q = q.eq("program_id", programId);
  const { data, error } = await q;
  if (error) throw error;
  if (!data.length) return [];

  const [veh, prog] = await Promise.all([
    supabase.from("tw_vehicles").select("id,number,division")
      .in("id", [...new Set(data.map((r) => r.vehicle_id))]),
    supabase.from("tw_pm_programs").select("id,name,category")
      .in("id", [...new Set(data.map((r) => r.program_id))]),
  ]);
  for (const r of [veh, prog]) if (r.error) throw r.error;
  const byVeh = new Map((veh.data || []).map((v) => [v.id, v]));
  const byProg = new Map((prog.data || []).map((p) => [p.id, p]));

  return data.map((r) => ({
    id: r.id,
    date: r.done_date,
    vehId: r.vehicle_id,
    truck: byVeh.get(r.vehicle_id)?.number || "—",
    div: byVeh.get(r.vehicle_id)?.division || "",
    programId: r.program_id,
    program: byProg.get(r.program_id)?.name || "—",
    category: byProg.get(r.program_id)?.category || "",
    odo: r.done_odometer,
    engineHours: r.engine_hours == null ? null : Number(r.engine_hours),
    hours: r.hours == null ? null : Number(r.hours),
    by: r.done_by || "",
    note: r.note || "",
    at: r.created_at,
  }));
}

export async function deleteCompletion(id) {
  check(await supabase.from("tw_pm_completions").delete().eq("id", id));
}
