/* Sending a repair back to Motive.

   A mechanic marks a defect repaired in the app; this tells Motive's
   DVIR the same thing, with their name and their note on it.

   The whole file is built around one asymmetry. Reading Motive wrong
   shows up as bad data on our screens, which somebody notices and we
   fix. Writing Motive wrong puts a false repair certification on a
   federal inspection record, which nobody notices, and which is the
   thing an auditor reads. So:

   - Nothing writes unless MOTIVE_WRITEBACK is "on". Not a dry-run flag
     that defaults to writing, not a comment — an environment variable
     that has to be set on purpose, so the first live write is somebody's
     decision rather than a deploy's side effect.

   - Only defects the app itself holds as repaired, from Motive, with a
     named mechanic against them. planResolve re-checks all three
     immediately before building the payload.

   - A defect resolves once. tw_defect_dvirs.sent_status is stamped only
     after Motive returns 2xx, and a row is only sent again when what the
     app holds and what Motive holds have actually diverged — which is
     also how a reopen gets sent: the app says open, Motive says
     repaired, so the correction goes out.

   - Failures are recorded and give up. Three attempts, then the row sits
     with its error visible rather than hammering Motive forever. */

import { createClient } from "@supabase/supabase-js";
import { findReports, partsStatus, checkAgainstMotive, confirmAgainstMotive,
  putDefectStatuses, planResolve, pickPending, haulUnits, closableAfterSend } from "./motive.mjs";

export const MAX_ATTEMPTS = 3;
/* A link tried within this long is left for the next run. */
export const QUIET_MS = 30 * 60 * 1000;

/* Same shape as sync.mjs's env(), minus the insistence on Motive: this
   also runs as a reporting dry run where a missing key is worth saying
   plainly rather than throwing. */
export function env() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Not configured: SUPABASE_URL / SUPABASE_ANON_KEY are not set.");
  return {
    motiveKey: process.env.MOTIVE_API_KEY || null,
    /* The switch. Anything other than "on" and this reports what it
       would send and sends nothing. */
    enabled: (process.env.MOTIVE_WRITEBACK || "").trim().toLowerCase() === "on",
    /* Only repairs recorded at or after this moment are sent. Set when
       the write-back was switched on, so the months of repairs before it
       are not certified to Motive in one batch. Required to write. */
    from: fromOf(process.env.MOTIVE_WRITEBACK_FROM),
    db: createClient(url, key),
  };
}

export function fromOf(v) {
  const t = String(v || "").trim();
  if (!t || Number.isNaN(Date.parse(t))) return null;
  return new Date(Date.parse(t)).toISOString();
}

/* Two plain reads. The join happens in pickPending, where it can be
   tested — see the note there. */
async function readLinksAndDefects(db) {
  const { data: links, error: e1 } = await db.from("tw_defect_dvirs")
    .select("id,defect_id,log_id,part_id,report_id,unit_number,reported_on," +
            "attempts,sent_status,sent_by,last_tried_at")
    .lt("attempts", MAX_ATTEMPTS)
    .order("reported_on", { ascending: true })
    .limit(2000);
  if (e1) throw e1;

  const { data: defects, error: e2 } = await db.from("tw_defects")
    .select("id,defect_key,state,source,repaired_by,repaired_at,repair_note,category")
    .eq("source", "motive")
    .neq("state", "closed")
    .limit(2000);
  if (e2) throw e2;

  return { links: links || [], defectsById: new Map((defects || []).map((d) => [d.id, d])) };
}

/* The mechanics, with the email and Motive id each has on file: a
   repair recorded under an email is credited to the mechanic it belongs
   to, and the Motive id goes with the name when there is one. */
async function roster(db) {
  const { data, error } = await db.from("tw_mechanics").select("name,email,motive_user_id");
  if (error) throw error;
  return data || [];
}

async function vehicleMotiveIds(db) {
  const { data, error } = await db.from("tw_vehicles").select("number,motive_vehicle_id,motive_haul");
  if (error) throw error;
  const m = new Map();
  for (const r of data || []) if (r.motive_vehicle_id) m.set(r.number, Number(r.motive_vehicle_id));
  /* Only the Haul Division's trucks are ever sent; see HAUL_GROUP. */
  m.haul = haulUnits(data || []);
  return m;
}

export async function runResolve({ motiveKey, enabled, from = null, db }, { write = false, limit = 25 } = {}) {
  const [{ links, defectsById }, people, vehicles] = await Promise.all([
    readLinksAndDefects(db), roster(db), vehicleMotiveIds(db),
  ]);

  const picked = pickPending(links, defectsById, { maxAttempts: MAX_ATTEMPTS, from, quietMs: QUIET_MS });
  const pending = picked
    .map(({ link: l, defect: d, want }) => ({
      linkId: l.id,
      logId: l.log_id,
      partId: l.part_id,
      reportId: l.report_id,
      unit: l.unit_number,
      reportedOn: l.reported_on,
      motiveVehicleId: vehicles.get(l.unit_number) || null,
      defectId: d.id,
      defectKey: d.defect_key,
      category: d.category,
      state: d.state,
      source: d.source,
      repairedBy: d.repaired_by,
      repairNote: d.repair_note,
      repairedAt: d.repaired_at,
      sentBy: l.sent_by,
      want,
    }));

  const plan = planResolve(pending, { roster: people, limit, haul: vehicles.haul });
  const out = {
    from,
    /* Repaired before `from`: never sent, by design. */
    heldBack: picked.heldBack || 0,
    pending: pending.length,
    reportsToUpdate: plan.calls.length,
    defectsToResolve: plan.calls.reduce(
      (n, c) => n + c.links.filter((l) => l.want === "repaired").length, 0),
    /* Reported on its own, because it means something different and
       worse: a repair we already certified to Motive is being withdrawn. */
    defectsToReopen: plan.calls.reduce(
      (n, c) => n + c.links.filter((l) => l.want === "open").length, 0),
    skipped: plan.skipped.map((s) => ({ unit: s.unit, key: s.defectKey, why: s.why })),
    mechanicsMapped: people.filter((m) => m.motive_user_id).length,
    /* The exact bodies. A dry run is only useful if it shows what would
       actually be sent, names and notes included. */
    payloads: plan.calls.slice(0, 5).map((c) => ({
      report: c.reportId || `(look up from log_id ${c.logId})`,
      unit: c.unit, defect_statuses: c.defect_statuses,
    })),
  };

  if (!write) return { dryRun: true, writebackEnabled: enabled, ...out };
  if (!enabled)
    return { dryRun: true, writebackEnabled: false, ...out,
             refused: "MOTIVE_WRITEBACK is not \"on\", so nothing was sent to Motive." };
  if (!motiveKey)
    return { dryRun: true, writebackEnabled: true, ...out,
             refused: "MOTIVE_API_KEY is not set, so nothing was sent to Motive." };
  if (!from)
    return { dryRun: true, writebackEnabled: true, ...out,
             refused: "MOTIVE_WRITEBACK_FROM is not set, so nothing was sent to Motive. "
               + "It says from when repairs are sent; without it every old repair would go at once." };

  const now = new Date().toISOString();
  let updated = 0, failed = 0;
  const results = [];

  const bump = async (ls, message) => {
    for (const l of ls) {
      const row = links.find((r) => r.id === l.id);
      await db.from("tw_defect_dvirs")
        .update({ attempts: (row?.attempts || 0) + 1, last_error: String(message).slice(0, 400) })
        .eq("id", l.id);
    }
  };
  const stamp = async (l, patch) => {
    const { error } = await db.from("tw_defect_dvirs")
      .update({ sent_status: l.want, sent_at: now, last_error: null, ...patch }).eq("id", l.id);
    if (error) throw error;
  };

  for (const call of plan.calls) {
    let reportId = call.reportId;
    try {
      /* Claimed first: a second copy of this run, started while this one
         is still going, leaves these links alone. */
      await db.from("tw_defect_dvirs").update({ last_tried_at: now })
        .in("id", call.links.map((l) => l.id));

      const where = { motiveVehicleId: call.motiveVehicleId, date: call.date, logId: call.logId };
      const reports = await findReports(motiveKey, where);
      if (!reports.length) throw new Error(`No Motive report found for log_id ${call.logId} on ${call.date}`);

      /* What Motive holds now, across every report on that log. Anything
         already dealt with there is left alone and recorded as done; a
         part on none of them is never sent. */
      const st = partsStatus(reports);
      const { send, already, missing } = checkAgainstMotive(call, st);
      for (const l of already) {
        await stamp(l, { sent_by: l.motiveBy || "Motive", report_id: st.get(String(l.partId))?.reportId ?? null });
      }
      if (missing.length) {
        await bump(missing, `Part ${missing.map((l) => l.partId).join(", ")} is on none of the `
          + `${reports.length} Motive report(s) for log ${call.logId}`);
      }

      if (!send.defect_statuses.length) {
        results.push({ unit: call.unit, ok: true, sent: 0,
                       alreadyInMotive: already.length, missing: missing.length });
        continue;
      }

      /* One PUT per report the parts are actually on, carrying that
         report's own inspection time. */
      const byReport = new Map();
      for (const l of send.links) {
        const rid = st.get(String(l.partId)).reportId;
        if (!byReport.has(rid)) byReport.set(rid, []);
        byReport.get(rid).push(l);
      }
      const putOk = [];
      for (const [rid, ls] of byReport) {
        reportId = rid;
        const ids = new Set(ls.map((l) => String(l.partId)));
        const statuses = send.defect_statuses
          .map((g) => ({ ...g, resolved_defects: g.resolved_defects.filter((id) => ids.has(String(id))) }))
          .filter((g) => g.resolved_defects.length);
        const time = st.get(String(ls[0].partId)).time;
        const res = await putDefectStatuses(motiveKey, rid, statuses, { time });
        if (!res.ok) { failed += 1; await bump(ls, `Motive ${res.status} on report ${rid}: ${res.text}`); continue; }
        putOk.push({ rid, ls, statuses, shape: res.shape, status: res.status });
      }
      if (!putOk.length) {
        results.push({ unit: call.unit, ok: false, sent: 0, error: "Motive refused every update" });
        continue;
      }

      /* Read back. Only what reads back as sent is stamped; the rest
         stays pending and counts an attempt. */
      const after = partsStatus(await findReports(motiveKey, where));
      for (const { rid, ls, statuses, shape, status } of putOk) {
        const { ok, not } = confirmAgainstMotive(ls, after);
        for (const l of ok) await stamp(l, { sent_by: l.by, report_id: rid });
        if (not.length) {
          failed += 1;
          await bump(not, `Motive took the update (${status}, ${shape}) on report ${rid} but its DVIR still shows `
            + not.map((l) => `${l.partId}: ${l.motiveStatus}`).join(", "));
        }
        if (ok.length) updated += 1;
        results.push({ unit: call.unit, report: rid, shape, sent: ls.length, confirmed: ok.length,
                       notConfirmed: not.length, alreadyInMotive: already.length, missing: missing.length,
                       ok: !not.length });
        if (ok.length) {
          const okIds = new Set(ok.map((l) => String(l.partId)));
          const sent = statuses
            .map((g) => ({ ...g, resolved_defects: g.resolved_defects.filter((id) => okIds.has(String(id))) }))
            .filter((g) => g.resolved_defects.length);
          const names = [...new Set(sent.map((x) => x.mechanic_name))].join(", ");
          const reopened = ok.filter((l) => l.want === "open").length;
          const repaired = ok.length - reopened;
          const { error: logErr } = await db.from("tw_work_log").insert({
            event_type: "defect_resolved_in_motive",
            actor_name: names,
            unit_number: call.unit,
            summary: `${call.unit} — Motive DVIR updated: `
              + [repaired && `${repaired} marked repaired`,
                 reopened && `${reopened} put back to open`].filter(Boolean).join(", "),
            detail: { report_id: rid, log_id: call.logId, shape, defect_statuses: sent },
          });
          if (logErr) console.warn("work log write failed:", logErr.message);
        }
      }
    } catch (e) {
      failed += 1;
      const message = String(e?.message || e).slice(0, 400);
      results.push({ unit: call.unit, report: reportId || null, ok: false, error: message });
      /* Counted per attempt, so a report that keeps failing stops being
         retried instead of being sent every time the app nudges. */
      await bump(e?.links || call.links, message);
    }
  }

  /* Close here what Motive now holds as dealt with on every DVIR. */
  let closed = 0;
  const touched = [...new Set(pending.map((p) => p.defectId))];
  for (let i = 0; i < touched.length; i += 100) {
    const ids = touched.slice(i, i + 100);
    const [{ data: ls, error: e1 }, { data: ds, error: e2 }] = await Promise.all([
      db.from("tw_defect_dvirs").select("defect_id,sent_status").in("defect_id", ids),
      db.from("tw_defects").select("id,state,unit_number,category,defect_key").in("id", ids),
    ]);
    if (e1 || e2) { console.warn("close check failed:", (e1 || e2).message); break; }
    for (const d of closableAfterSend(ls || [], new Map((ds || []).map((x) => [x.id, x])))) {
      const { error } = await db.from("tw_defects")
        .update({ state: "closed", closed_at: now, updated_at: now })
        .eq("id", d.id).eq("state", "repaired");
      if (error) { console.warn("close failed:", error.message); continue; }
      closed += 1;
      const { error: logErr } = await db.from("tw_work_log").insert({
        event_type: "defect_closed",
        actor_name: "Motive write-back",
        unit_number: d.unit_number,
        summary: `${d.unit_number} — ${d.category || "defect"} closed: Motive shows it repaired on every DVIR`,
        detail: { defect_key: d.defect_key, via: "write-back read-back" },
      });
      if (logErr) console.warn("work log write failed:", logErr.message);
    }
  }

  return { dryRun: false, writebackEnabled: true, ...out, updated, failed, closed, results };
}
