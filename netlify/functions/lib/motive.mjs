/* Pulling from Motive.

   Two things come across: the odometer on every truck, and DVIR defects.
   Both are written the same way — idempotently, so running twice changes
   nothing, and so a run that dies halfway can just be run again.

   The odometer is the part to be careful with. Tire wear in this app is
   miles per 32nd, and the miles come from the difference between the
   odometer when a tire was mounted and the odometer now. Those mounted
   readings were typed in by somebody reading a dash. So a synced number
   that measures a different thing than the dash does would not look
   wrong — it would quietly produce wear rates that are wrong, on the one
   screen people are meant to trust. Hence WHICH_ODOMETER below, and the
   guard that refuses a reading that goes backwards. */

const BASE = "https://api.gomotive.com";

/* Motive returns two. `odometer` is the engine's own, the number on the
   dash. `true_odometer` is Motive's calibrated distance, and their docs
   recommend it for service scheduling.

   We take the dash one, because it is the one our existing readings are
   in and mixing the two would corrupt every wear rate. The dry run
   reports both against what we already have, so this is checkable rather
   than assumed — see compareOdometers(). */
const WHICH_ODOMETER = "odometer";

class MotiveError extends Error {}

async function motive(path, key, params = {}) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach((x) => url.searchParams.append(k, x));
    else if (v != null) url.searchParams.set(k, v);
  }
  const res = await fetch(url, {
    headers: {
      "X-API-Key": key,
      /* Imperial. The fleet is in miles and the app has no unit concept —
         a silent switch to km would read as a truck doing 1.6x the miles. */
      "X-Metric-Units": "false",
      Accept: "application/json",
    },
  });
  const body = await res.text();
  if (!res.ok) {
    throw new MotiveError(
      `Motive ${res.status} on ${path}: ${body.slice(0, 300)}`
    );
  }
  try { return JSON.parse(body); }
  catch { throw new MotiveError(`Motive sent back something that is not JSON on ${path}`); }
}

/* Motive pages at 25 by default. Ask for more, and keep going until a
   page comes back short — the same trap as the PostgREST row cap, where
   taking the first page silently means "the fleet is 25 trucks". */
async function motiveAll(path, key, params, pluck) {
  const out = [];
  for (let page = 1; page <= 200; page++) {
    const data = await motive(path, key, { ...params, per_page: 100, page_no: page });
    const batch = pluck(data);
    out.push(...batch);
    if (batch.length < 100) return out;
  }
  throw new MotiveError(`${path} did not stop paging — refusing to loop forever`);
}

/* Motive's documented shape and Motive's actual shape have already
   disagreed once here, so this can hand back what actually arrived
   rather than what we hoped for. Dry run only, behind the token. */
export async function fetchRawVehicles(key, n = 2) {
  const d = await motive("/v2/vehicle_locations", key,
                         { vehicle_status: "active", per_page: n, page_no: 1 });
  return (d.vehicles || []).slice(0, n);
}

export async function fetchVehicleOdometers(key) {
  const rows = await motiveAll(
    "/v2/vehicle_locations", key, { vehicle_status: "active" },
    (d) => d.vehicles || []
  );
  return rows.map((w) => {
    const v = w.vehicle || w;
    /* Documented at vehicle.odometer, but Motive has also been seen
       putting it inside current_location. Take whichever is actually
       there rather than trusting one spelling. */
    const loc = v.current_location || {};
    return {
      motiveId: v.id,
      number: v.number,
      odometer: num(v.odometer ?? loc.odometer),
      trueOdometer: num(v.true_odometer ?? loc.true_odometer),
      at: loc.located_at || null,
    };
  });
}

export async function fetchRawInspections(key, sinceISO, n = 2, status = "with_defects") {
  const d = await motive("/v1/inspection_reports", key,
    { start_date: sinceISO, status, per_page: n, page_no: 1 });
  return (d.inspection_reports || []).slice(0, n);
}

/* A DVIR comes back as every line of the checklist, not just the faults.
   An entry with type "none" means the driver looked at it and it was
   fine. Thirty days of those is roughly three thousand rows, and
   importing them would bury the real defects under "Air Lines — fine".
   So only minor and major are defects; everything else is a clean
   inspection and is dropped.

   Every field here sits one level lower than Motive documents it:
   defects[].defect.{...}, the report is keyed log_id rather than id,
   and there is no nested vehicle object at all — just vehicle_number.
   All of that was found by looking at a real response. */
const REAL_DEFECT = new Set(["minor", "major"]);

/* `status` filters which reports come back. Motive accepts exactly
   all, with_defects, with_no_defects, with_signature_missing, unknown,
   harmless and corrected — "open" is NOT among them and the endpoint
   answers 400 "status does not have a valid value".

   That matters because a report carries its own `status` field whose
   value IS "open", which is what led to asking for it as a filter. The
   report-level status is the DVIR's paperwork state, and it is already
   in the with_defects feed, so reading it needs no second call. */
export async function fetchInspectionDefects(key, sinceISO, status = "with_defects") {
  const rows = await motiveAll(
    "/v1/inspection_reports", key,
    { start_date: sinceISO, status },
    (d) => d.inspection_reports || []
  );
  const out = [];
  let checklistLines = 0;
  for (const w of rows) {
    const r = w.inspection_report || w;
    const reportId = r.log_id ?? r.id;
    for (const dw of r.defects || []) {
      const d = dw.defect || dw;
      const type = (d.type || "").toLowerCase();
      if (!REAL_DEFECT.has(type)) { checklistLines++; continue; }
      out.push({
        /* Stable across runs, and prefixed so it can never collide with
           a hand-logged defect — those are keyed manual:unit:timestamp. */
        key: `motive:${reportId}:${d.id}`,
        motiveVehicleId: r.vehicle?.id ?? null,
        unit: r.vehicle?.number || r.vehicle_number || "",
        date: (r.date || r.time || "").slice(0, 10),
        where: r.location || null,
        category: d.category || null,
        note: d.notes || null,
        area: d.area || null,
        /* Motive's own word for it. The report-level status is about the
           paperwork being signed off, not about the truck. */
        unsafe: type === "major",
        /* The DVIR's own paperwork state. Kept for the dry run's
           reportStates, and deliberately NOT what closing runs on — a
           report can read "resolved" while the defect on it is still
           open. See planClosuresFromParts. */
        reportStatus: r.status || null,
        /* Deliberately not kept: picture_url is a signed S3 link that
           expires in fifteen minutes, so storing it would save a dead
           link. */
      });
    }
  }
  out.checklistLines = checklistLines;
  return out;
}

/* The state of every inspected part, which is what says whether a fault
   has been dealt with in Motive.

   This reads /v2, not the /v1 feed the import uses, because v1 hands
   back a report-level `defects` array and v2 hands back `inspected_parts`
   with a `status` on each one. That per-part status is the whole point:
   the report's own status is not it. A live example — HT-1373 on
   2026-09-04, report 10954864043 — comes back with status "resolved"
   while its one defect part, "Check engine and wrench light is on", is
   still "open". Closing on the report status would have marked that
   fault dealt with while the truck still had it.

   Asked for as with_defects: a report that had a defect still has one
   after the defect is resolved, so the resolution shows up here. If
   Motive ever moves resolved reports out of that feed, parts stop being
   seen and nothing closes — which is the safe way for this to break. */
export async function fetchInspectionParts(key, sinceISO, status = "with_defects") {
  const rows = await motiveAll(
    "/v2/inspection_reports", key,
    { start_date: sinceISO, status },
    (d) => d.inspection_reports || []
  );
  const out = new Map();
  for (const w of rows) {
    const r = w.inspection_report || w;
    const logId = r.log_id ?? r.id;
    for (const part of r.inspected_parts || []) {
      out.set(`${logId}:${part.id}`, {
        logId,
        partId: part.id,
        reportId: r.id ?? null,
        status: part.status || null,
        type: (part.type || "").toLowerCase(),
        /* Filled in when a mechanic actually records a resolution.
           Unambiguous where a bare status is not. */
        hasMechanic: part.mechanic_details != null,
        /* Kept for the sibling rule below, never to close on its own —
           see planClosuresFromParts. The report's status is Motive
           saying it has finished with the report; the part's status is
           Motive saying it has finished with the fault, and they
           disagree often enough that one of them has to be a
           corroborating signal rather than the signal. */
        reportStatus: (r.status || "").toLowerCase() || null,
        category: part.category || null,
        notes: part.notes || null,
        unit: (r.vehicle && r.vehicle.number) || r.vehicle_number || null,
        date: r.date || null,
      });
    }
  }
  return out;
}

const num = (x) => (x == null || x === "" || Number.isNaN(Number(x)) ? null : Number(x));

export const todayISO = () => new Date().toISOString().slice(0, 10);

/* ── Deciding what to write ──────────────────────────────────────── */

/* An odometer only goes up. If Motive says a truck has fewer miles than
   we already recorded, something is wrong — the wrong field, a remapped
   unit, a replaced ECM — and writing it would put a backwards reading
   into the middle of a wear calculation. Report it, do not write it. */
export function planOdometer(fromMotive, vehicles, latestByVehicle, field = WHICH_ODOMETER) {
  const byMotiveId = new Map(
    vehicles.filter((v) => v.motive_vehicle_id != null)
            .map((v) => [String(v.motive_vehicle_id), v])
  );
  const write = [], backwards = [], unmatched = [], noReading = [];

  for (const r of fromMotive) {
    const v = byMotiveId.get(String(r.motiveId));
    if (!v) { unmatched.push({ motiveId: r.motiveId, number: r.number }); continue; }

    const raw = field === "true_odometer" ? r.trueOdometer : r.odometer;
    if (raw == null) { noReading.push({ unit: v.number }); continue; }
    const odometer = Math.round(raw);

    const known = latestByVehicle.get(v.id);
    if (known != null && odometer < known) {
      backwards.push({ unit: v.number, weHave: known, motiveSays: odometer });
      continue;
    }
    write.push({
      vehicle_id: v.id,
      reading_date: (r.at || "").slice(0, 10) || todayISO(),
      odometer,
      source: "motive",
      recorded_by: "motive-sync",
      _unit: v.number,
      _gain: known == null ? null : odometer - known,
    });
  }
  return { write, backwards, unmatched, noReading };
}

/* Which of the two fields actually lines up with the readings people
   typed in. Run before trusting either. */
export function compareOdometers(fromMotive, vehicles, latestByVehicle) {
  const byMotiveId = new Map(
    vehicles.filter((v) => v.motive_vehicle_id != null)
            .map((v) => [String(v.motive_vehicle_id), v])
  );
  const rows = [];
  for (const r of fromMotive) {
    const v = byMotiveId.get(String(r.motiveId));
    if (!v) continue;
    const known = latestByVehicle.get(v.id);
    if (known == null) continue;
    rows.push({
      unit: v.number,
      weHave: known,
      odometer: r.odometer == null ? null : Math.round(r.odometer),
      trueOdometer: r.trueOdometer == null ? null : Math.round(r.trueOdometer),
      offBy: r.odometer == null ? null : Math.round(r.odometer) - known,
      trueOffBy: r.trueOdometer == null ? null : Math.round(r.trueOdometer) - known,
    });
  }
  return rows;
}

/* Motive issues a fresh defect id on every inspection, so the same broken
   mirror reported Monday and Tuesday arrives as two unrelated defects. If
   we took them at face value the board would fill with duplicates of one
   physical problem.

   So a defect that matches one already open on the same unit, in the same
   category, is treated as the same fault reported again: it bumps the
   count and the last-reported date rather than opening a second row. That
   is what report_count and last_reported are in the schema for.

   A REPAIRED defect is never matched against. If the mirror was fixed and
   is written up again, it genuinely broke again, and that is a new job —
   not a reopening of the closed one. */
/* The Haul Division, as Motive files it: the trucks in its "Haul
   Division" group or any group under it (Dump Trucks, Asphalt Tankers,
   Haul CDL, ...). Motive holds the whole company, and only these trucks'
   DVIRs belong on this shop's board, get their photos copied, or have
   repairs sent back from here.

   Not the unit number: HT-746 and HT-712 are HT- trucks in other
   divisions, and LT-1226 and A-82 are in the haul group. Not the app's
   division column either, which has haul trucks filed under OT. The
   nightly sync reads the group and keeps tw_vehicles.motive_haul in
   step; everything else reads that column. */
export const HAUL_GROUP = "Haul Division";
const unitKey = (u) => String(u || "").trim().toUpperCase();

export function haulUnits(vehicles = []) {
  return new Set(vehicles.filter((v) => v.motive_haul === true).map((v) => unitKey(v.number)));
}
export const isHaulUnit = (unit, haul) => !!haul && haul.has(unitKey(unit));

/* Which Motive vehicles are in the group, from the group tree and each
   vehicle's group_ids. Pure, so it can be tested on fixtures. Null when
   there is no such group — a renamed group must not read as "no trucks". */
export function haulFromGroups(groups = [], vehicles = [], name = HAUL_GROUP) {
  const g = groups.map((w) => w.group || w);
  const root = g.find((x) => String(x.name || "").trim().toLowerCase() === name.toLowerCase());
  if (!root) return null;
  const inTree = new Set([String(root.id)]);
  for (let grew = true; grew;) {
    grew = false;
    for (const x of g) {
      if (x.parent_id != null && inTree.has(String(x.parent_id)) && !inTree.has(String(x.id))) {
        inTree.add(String(x.id)); grew = true;
      }
    }
  }
  const ids = new Set(), numbers = new Set();
  for (const w of vehicles) {
    const v = w.vehicle || w;
    if ((v.group_ids || []).some((id) => inTree.has(String(id)))) {
      ids.add(String(v.id));
      if (v.number) numbers.add(unitKey(v.number));
    }
  }
  return { groupId: root.id, groups: inTree.size, ids, numbers };
}

export async function fetchHaul(key) {
  const [groups, vehicles] = await Promise.all([
    motiveAll("/v1/groups", key, {}, (d) => d.groups || []),
    motiveAll("/v1/vehicles", key, {}, (d) => d.vehicles || []),
  ]);
  return haulFromGroups(groups, vehicles);
}

export function planDefects(fromMotive, vehicles, existing, { haul = null } = {}) {
  const haulSet = haul || haulUnits(vehicles);
  const byMotiveId = new Map(
    vehicles.filter((v) => v.motive_vehicle_id != null)
            .map((v) => [String(v.motive_vehicle_id), v])
  );
  /* Inspection reports carry no vehicle id, only vehicle_number, so the
     unit number has to be able to do the matching on its own. */
  const byNumber = new Map(vehicles.map((v) => [norm(v.number), v]));

  const seenKeys = new Set(existing.map((d) => d.defect_key));
  /* Only open and claimed ones are candidates to be "the same fault".
     A repaired or closed one is finished business: a fresh report of the
     same fault is a NEW defect, not a reason to reopen the old row and
     lose who fixed it and what they wrote. */
  const openIdx = new Map();
  for (const d of existing) {
    if (d.state === "repaired" || d.state === "closed") continue;
    openIdx.set(faultOf(d.unit_number, d.category, d.note), d);
  }

  const create = [], bump = [], already = [], otherDivision = [];
  /* Every DVIR a fault was written up on, not just the one that opened
     the row. A fault reported eight mornings running is eight separate
     Motive defects on eight separate reports; the board rightly shows
     one job, but telling Motive it is fixed means telling all eight.
     Without this only the first would ever be closed. */
  const links = [];
  const link = (ownerKey, d, unit, date) => {
    const [, logId, partId] = d.key.split(":");
    links.push({
      owner_key: ownerKey,
      log_id: Number(logId),
      part_id: Number(partId),
      unit_number: unit,
      reported_on: date,
    });
  };

  for (const d of fromMotive) {
    if (seenKeys.has(d.key)) { already.push(d.key); continue; }
    const v = (d.motiveVehicleId != null && byMotiveId.get(String(d.motiveVehicleId)))
      || byNumber.get(norm(d.unit)) || null;
    const unit = v ? v.number : (d.unit || "unknown");
    if (!isHaulUnit(unit, haulSet)) { otherDivision.push(unit); continue; }
    const date = d.date || todayISO();

    const open = openIdx.get(faultOf(unit, d.category, d.note));

    /* Matched a row this same run created rather than one already in the
       database. There is no id to update yet, so fold the repeat into the
       pending insert instead of emitting an UPDATE against a null id. */
    if (open && open.id == null) {
      link(open.defect_key, d, unit, date);
      open.report_count = (open.report_count || 1) + 1;
      if (date > open.last_reported) open.last_reported = date;
      if (date < open.first_reported) open.first_reported = date;
      if (d.unsafe) { open.severity = "major"; open.safety = "unsafe"; }
      continue;
    }

    if (open) {
      link(open.defect_key, d, unit, date);
      bump.push({
        id: open.id,
        unit,
        category: d.category,
        /* Dates only ever move forward. A backfill reaching further back
           than the row's first_reported would otherwise make
           last_reported < first_reported and trip the check constraint. */
        last_reported: date > open.last_reported ? date : open.last_reported,
        first_reported: date < open.first_reported ? date : open.first_reported,
        report_count: (open.report_count || 1) + 1,
        /* An unsafe write-up on a fault we had logged as minor upgrades
           it. It never downgrades: once a truck is called unsafe, a later
           quieter report is not permission to put it back on the road. */
        ...(d.unsafe ? { severity: "major", safety: "unsafe" } : {}),
      });
      open.report_count = (open.report_count || 1) + 1;
      open.last_reported = date > open.last_reported ? date : open.last_reported;
      continue;
    }

    const row = {
      defect_key: d.key,
      report_count: 1,
      vehicle_id: v ? v.id : null,
      unit_number: unit,
      category: d.category,
      note: d.note,
      driver: d.driver || null,
      location: d.where,
      severity: d.unsafe ? "major" : "minor",
      safety: d.unsafe ? "unsafe" : "safe",
      first_reported: date,
      last_reported: date,
      source: "motive",
      state: "open",
      created_by: "motive-sync",
    };
    create.push(row);
    link(d.key, d, unit, date);
    /* The same object, not a copy: a repeat later in this run folds into
       the row that is about to be inserted. */
    openIdx.set(faultOf(unit, d.category, d.note), row);
  }
  return { create, bump, already, links, otherDivision };
}

/* What counts as "the same fault reported again".

   The notes are part of it, not just the category. Motive's commonest
   category is literally "Other", where the note IS the fault — merging
   two different "Other" write-ups on one truck would silently lose a
   real defect. Splitting when we should have merged leaves a visible
   duplicate somebody can close in a second; merging when we should have
   split loses a fault nobody ever sees. So it splits. */
const norm = (x) => (x || "").trim().toLowerCase().replace(/\s+/g, " ");
const faultOf = (unit, category, note) =>
  `${norm(unit)}|${norm(category)}|${norm(note)}`;


/* ── Closing a defect ─────────────────────────────────────────────
   Jason's rule 1 stands: Motive owns whether a fault is dealt with, and
   this only ever agrees with Motive. What changed is that there is now a
   signal worth agreeing with.

   The first attempt read a second feed, `status=open`, and closed
   anything missing from it. That feed does not exist — `open` is a value
   the report-level status FIELD takes, not a value the status FILTER
   accepts, and Motive answers 400. The live dry run caught it.

   The rebuild after that was going to use the report-level status from
   the feed we already fetch. That is also wrong, and it took a live
   report to see why: report 10954864043 on HT-1373 comes back with
   status "resolved" while the defect on it is still "open". A report's
   status is about the report. A defect's status is on the part.

   So closing now reads the per-part status out of the v2 feed, and it is
   a POSITIVE rule — Motive says this part is no longer open — rather
   than the absence-inference it started as. Absence closes nothing:
   a part we did not see stays open here, so a broken feed, a bad key or
   a changed parameter can only ever fail to close, never over-close.

   Four fences, and each one guards a different way of being wrong:

   1. **Only Motive's own.** A hand-logged defect is not Motive's to
      close.

   2. **Only parts we actually saw, with a status we actually got.** No
      part in the feed, or a null status, means no opinion, means leave
      it alone.

   3. **"good" is not "repaired".** A part we imported as a defect coming
      back "good" is a contradiction, not a repair — most likely the
      record changed shape under us. It closes only if a mechanic's
      details are attached, which is somebody actually signing off.
      Every other non-open value (repaired, resolved, corrected,
      no_repair_needed, harmless, and whatever Motive adds next) means
      dealt with. Stated as a positive rule about `open` rather than a
      list of closed-states to match, because the next unseen value would
      otherwise read as still open forever.

   4. **A collapsed run refuses.** Closing more than 80% of candidates at
      once, above a floor of four, looks like a feed problem rather than
      a week's repairs.

   Closing never touches repaired_by or repair_note. Who fixed it and
   what they wrote is the record; closing only says Motive agrees. */

export const CLOSE_GUARD = { maxRatio: 0.8, minToApplyRatio: 4 };

/* `parts` is the map from fetchInspectionParts, keyed "<log_id>:<part_id>".
   `links` are our tw_defect_dvirs rows — every DVIR each fault was
   written up on. `defects` are the rows the shop holds.

   A fault is closed when ANY of its DVIRs says Motive is done with it.
   The shop sees one job; the moment somebody deals with it in Motive,
   that job is finished here, whether or not the older write-ups of the
   same fault were each resolved individually. An older report left open
   cannot drag it back: planDefects never matches a repeat against a
   closed row, so a genuine recurrence arrives as a new defect with its
   own key — which is what an auditor should read. */
/* Categories where the note IS the fault rather than a description of
   it. faultOf splits on the note for exactly these, and the sibling
   rule below has to respect the same line: two "Other" write-ups on one
   truck are two different jobs until the words say otherwise. */
const CATCH_ALL = new Set(["other", "", "misc", "miscellaneous"]);

/* How far after a fault was first written up a repair can still be
   taken as that fault's repair. The feed itself only reaches back a
   fortnight, so this mostly guards against a future wider window
   quietly reaching across a recurrence months later. */
export const SIBLING_DAYS = 30;

const daysBetween = (a, b) => {
  const ms = Date.parse(b) - Date.parse(a);
  return Number.isFinite(ms) ? ms / 86400000 : null;
};

/* The same fault, written up twice, resolved once.

   DT-866 is the case this exists for. The passenger headlight was
   written up on the 9:24 pre-trip AND again on the post-trip the same
   day. Alex Oswald fixed it that evening — "Had a broken wire, wire has
   been repaired" — and signed off the post-trip's part. Motive then
   marked the PRE-TRIP report "resolved" at the report level while
   leaving its own part "open", which is where it still sits nine days
   later, and where our board still showed the job.

   Closing on the report status would catch it, and must not: HT-1373
   report 10954864043 reads "resolved" with its defect part open and the
   check-engine light still on the truck. So the report status is a
   corroborating signal, never the signal. A fault closes this way only
   when ALL of:

     - Motive says it has finished with this fault's own report, AND
     - a part on the same unit, in the same category, was actually
       REPAIRED by a named mechanic, AND
     - that repair is dated on or after the fault was first written up,
       within a month of it.

   HT-1373 fails the second test — nothing on that truck was repaired by
   anybody — so it stays open, which is the whole point. */
function sameFaultRepairedElsewhere(parts, d, ownLinks) {
  const unit = norm(d.unit_number);
  const cat = norm(d.category);
  const mine = new Set(ownLinks.map((l) => `${l.log_id}:${l.part_id}`));
  for (const [key, p] of parts) {
    if (mine.has(key)) continue;
    const status = (p.status || "").toLowerCase();
    /* A named mechanic, not merely a status. This is somebody signing a
       federal inspection record to say they fixed it. */
    if (!p.hasMechanic) continue;
    if (status !== "repaired" && status !== "corrected") continue;
    if (norm(p.unit) !== unit || norm(p.category) !== cat) continue;
    /* "Other" is Motive's commonest category and means nothing on its
       own, so there the words have to agree too. */
    if (CATCH_ALL.has(cat) && norm(p.notes) !== norm(d.note)) continue;
    const gap = p.date && d.first_reported ? daysBetween(d.first_reported, p.date) : null;
    if (gap == null || gap < 0 || gap > SIBLING_DAYS) continue;
    return { status, logId: p.logId, partId: p.partId, on: p.date };
  }
  return null;
}

export function planClosuresFromParts(parts, links, defects, { guard = CLOSE_GUARD } = {}) {
  const byId = new Map(defects.map((d) => [d.id, d]));
  const statusSeen = {};
  const dealtWith = new Map();
  const linksByDefect = new Map();

  for (const l of links) {
    if (!linksByDefect.has(l.defect_id)) linksByDefect.set(l.defect_id, []);
    linksByDefect.get(l.defect_id).push(l);
    const part = parts.get(`${l.log_id}:${l.part_id}`);
    if (!part) continue;
    const status = (part.status || "").toLowerCase();
    /* Counted for every part we looked at, so a value nobody has thought
       about is visible in a dry run before it ever matters. */
    statusSeen[status || "(none)"] = (statusSeen[status || "(none)"] || 0) + 1;
    if (!status || status === "open") continue;
    if (status === "good" && !part.hasMechanic) continue;
    if (!dealtWith.has(l.defect_id))
      dealtWith.set(l.defect_id, { status, hasMechanic: part.hasMechanic, logId: l.log_id });
  }

  const candidates = defects.filter((d) => d.source === "motive" && d.state !== "closed");
  const close = [];
  let bySibling = 0;
  for (const d of candidates) {
    let hit = dealtWith.get(d.id);
    let sibling = null;
    if (!hit) {
      const own = linksByDefect.get(d.id) || [];
      /* Motive has to have finished with this fault's own report before
         anything elsewhere is allowed to speak for it. */
      const reportDone = own.some((l) => {
        const p = parts.get(`${l.log_id}:${l.part_id}`);
        return p && p.reportStatus === "resolved";
      });
      if (reportDone) sibling = sameFaultRepairedElsewhere(parts, d, own);
      if (!sibling) continue;
      bySibling += 1;
      hit = { status: sibling.status, hasMechanic: true, logId: sibling.logId };
    }
    close.push({
      id: d.id,
      defect_key: d.defect_key,
      unit_number: d.unit_number,
      category: d.category,
      motiveStatus: hit.status,
      logId: hit.logId,
      /* Which of the two rules closed it, so a dry run can be read. */
      viaSibling: sibling ? `${sibling.logId}:${sibling.partId} on ${sibling.on}` : null,
      /* Reported separately because they mean different things: a
         repaired one closing is the loop finishing, an open one closing
         means somebody dealt with it outside this system. */
      wasRepaired: d.state === "repaired",
    });
  }

  const ratio = candidates.length ? close.length / candidates.length : 0;
  const refuse =
    close.length >= guard.minToApplyRatio && ratio > guard.maxRatio
      ? `This would close ${close.length} of ${candidates.length} defects `
        + `(${Math.round(ratio * 100)}%), over the ${Math.round(guard.maxRatio * 100)}% `
        + `guard. That looks like a feed problem rather than a week's repairs, `
        + `so nothing was closed.`
      : null;

  return {
    close: refuse ? [] : close,
    candidates: candidates.length,
    partsSeen: parts.size,
    statusSeen,
    /* How many came the second way, so the new rule's reach is a number
       on the dry run rather than something to be taken on trust. */
    closedBySibling: refuse ? 0 : bySibling,
    refused: refuse,
  };
}

export { MotiveError, WHICH_ODOMETER };

/* ── Telling Motive a defect was repaired ─────────────────────────
   The other direction, and the one that writes to somebody else's
   system of record. A DVIR is the DOT document; what goes back on it is
   a mechanic's certification that a fault was fixed, so the fences here
   are about never certifying something a person did not.

   What Motive accepts is a `defect_statuses` block: mechanic details
   plus `resolved_defects`, a list of inspected-part ids, and a status of
   open, repaired or no_repair_needed. The part ids are the ones we
   already store — a defect_key of motive:2426508359:5708807065 carries
   the report's log_id and the inspected-part id, and 5708807065 is
   exactly what resolved_defects wants. That was checked against a live
   DVIR rather than assumed.

   What is NOT done here:

   - The report-level status is never sent. With Defect Level Resolution
     enabled Motive answers 400 to it, and this fleet has it enabled
     (every inspected part comes back with its own status and a
     mechanic_details slot). Resolving parts is the whole job.

   - No signature. mechanic_signature_url is produced when a person
     signs in Motive; nothing here forges one. This records who repaired
     the fault and what they wrote, which is what the app actually
     knows. */

const RESOLVE_STATUS = "repaired";

/* The request, as Motive actually takes it. Its docs are not reachable
   from the build environment; this shape comes from Motive's own answers
   to the first live write on 12/05:

     {inspection_report: {defect_statuses}} -> 400 "time is missing"
       (it never looked at defect_statuses: the wrapper is ignored)
     {defect_statuses}                      -> 400 "time is missing,
       defect_statuses is invalid, defect_statuses[mechanic_signed_at]
       is missing"

   So the body is flat, carries the report's `time`, and every
   defect_statuses entry carries mechanic_signed_at. `time` is sent as
   the report's own inspection time, read from the report a moment
   before, so the update cannot move the inspection to another time.
   The wrapped form is kept as a fallback on a 400/422 only; a rejected
   request changed nothing, so the retry cannot double-apply, and the
   read-back in resolve.mjs is what decides whether it worked. */
async function putJSON(path, key, body) {
  const res = await fetch(new URL(BASE + path), {
    method: "PUT",
    headers: {
      "X-API-Key": key,
      "X-Metric-Units": "false",
      "content-type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, status: res.status, text: (await res.text()).slice(0, 500) };
}

export function resolveBody(defectStatuses, { time } = {}) {
  return { ...(time ? { time } : {}), defect_statuses: defectStatuses };
}

/* The forms tried for one repair entry, in order, each only after
   Motive refused the one before with a 400/422. A refused request changed
   nothing, and the read-back decides whether anything worked.

   What Motive actually takes, found on the live backlog in December:
   `defect_statuses` as ONE object, not a list — a list came back
   "defect_statuses is invalid" every time, the object went in every
   time. So the object goes first, and a report with two repairs on it
   (two mechanics, or two days) is two requests, one entry each. */
export function resolveBodies(entry, { time } = {}) {
  const t = time ? { time } : {};
  return [
    { shape: "flat-object", body: { ...t, defect_statuses: entry } },
    { shape: "flat", body: { ...t, defect_statuses: [entry] } },
    { shape: "wrapped", body: { inspection_report: { ...t, defect_statuses: entry } } },
  ];
}

async function putOne(key, reportId, entry, { time } = {}) {
  const said = [];
  for (const { shape, body } of resolveBodies(entry, { time })) {
    const r = await putJSON(`/v2/inspection_reports/${reportId}`, key, body);
    if (r.ok) return { ...r, shape };
    said.push(`${shape}: ${r.status} ${r.text}`);
    if (r.status !== 400 && r.status !== 422) return { ...r, shape, text: said.join(" | ") };
  }
  return { ok: false, status: 400, shape: "none", text: said.join(" | ") };
}

/* Every entry its own request. ok when at least one went in: which
   parts actually changed is the read-back's call, part by part. */
export async function putDefectStatuses(key, reportId, defectStatuses, { time } = {}) {
  const results = [];
  for (const entry of defectStatuses) results.push(await putOne(key, reportId, entry, { time }));
  const good = results.filter((r) => r.ok);
  if (!good.length) return { ...results[0], text: results.map((r) => r.text).join(" || ") };
  return { ok: true, status: good[0].status, shape: [...new Set(good.map((r) => r.shape))].join(","),
           text: "", refused: results.length - good.length };
}

/* Finding the id the update endpoint wants.

   A report has two: log_id, which is what a defect_key was built from,
   and id, which is what /v2/inspection_reports/{id} addresses. They are
   different numbers on the same report — 2426508359 and 10955122615 on
   the DVIR this was checked against. Defects imported before this
   existed only carry log_id, so it is looked up: the day's reports for
   that one vehicle, matched on log_id. One extra GET per report, and the
   answer is cached on the row afterwards. */
const shiftDay = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/* `wide: false` stops after the one truck's reports. The unfiltered day
   is up to twenty pages of the whole company's inspections — fine for a
   repair now and then, but it once ate every six-second photo run for
   three runs on one defect it never found. */
export async function findReports(key, { motiveVehicleId, date, logId }, { wide = true } = {}) {
  if (!date || !logId) return [];

  /* Every report on that log, not the first: a driver's pre-trip and
     post-trip on the same day share one log_id, and the defect is on
     only one of them. Taking the first sent repairs to the wrong report. */
  const matches = (d) => (d.inspection_reports || [])
    .map((w) => w.inspection_report || w)
    .filter((r) => String(r.log_id) === String(logId));

  /* Narrowed to the one vehicle when we can, a day either side: the date
     we hold and the date Motive files the report under can differ by one
     across midnight. */
  if (motiveVehicleId) {
    const d = await motive("/v2/inspection_reports", key, {
      vehicle_ids: [motiveVehicleId],
      start_date: shiftDay(date, -1), end_date: shiftDay(date, 1), status: "all",
      per_page: 100, page_no: 1,
    });
    const hit = matches(d);
    if (hit.length) return hit;
  }
  if (!wide) return [];

  const found = [];
  for (let page = 1; page <= 20; page++) {
    const d = await motive("/v2/inspection_reports", key, {
      start_date: date, end_date: date, status: "all",
      per_page: 100, page_no: page,
    });
    found.push(...matches(d));
    if ((d.inspection_reports || []).length < 100) break;
  }
  return found;
}

/* The one report that holds this part, when a part is given; otherwise
   the first on the log. */
export async function findReport(key, where, opts = {}) {
  const reports = await findReports(key, where, opts);
  if (where.partId != null) {
    return reports.find((r) => (r.inspected_parts || []).some((p) => String(p.id) === String(where.partId)))
      || null;
  }
  return reports[0] || null;
}

export async function findReportId(key, where) {
  const r = await findReport(key, where);
  return r ? (r.id ?? null) : null;
}

/* Each inspected part on a report, by its id: what Motive says about it
   now, and who signed it off there if anybody did. */
export function partsStatus(reports) {
  const m = new Map();
  for (const report of [].concat(reports || []).filter(Boolean)) {
    for (const part of report.inspected_parts || []) {
      m.set(String(part.id), {
        status: String(part.status || "").toLowerCase(),
        mechanicName: (part.mechanic_details && part.mechanic_details.mechanic_name) || null,
        reportId: report.id ?? null,
        time: report.time || null,
      });
    }
  }
  return m;
}

/* Before sending: what Motive already holds.

   A defect somebody already resolved in Motive by hand carries their
   name, their note and their signature. Sending ours over it would
   replace a real sign-off with a copy of one, so a part Motive no longer
   holds open is left exactly as it is and only recorded here as dealt
   with. The same the other way: a reopen is not sent for a part Motive
   already shows open. A part that is not on the report at all is never
   sent — that is a wrong id, and a wrong id on a DOT record is the
   thing this file exists to prevent. */
export function checkAgainstMotive(call, statusByPart) {
  const already = [], missing = [], keep = new Set();
  for (const l of call.links) {
    const s = statusByPart.get(String(l.partId));
    if (!s) { missing.push(l); continue; }
    const done = l.want === "repaired" ? s.status !== "open" : s.status === "open";
    if (done) already.push({ ...l, motiveStatus: s.status, motiveBy: s.mechanicName });
    else keep.add(String(l.partId));
  }
  const defect_statuses = call.defect_statuses
    .map((g) => ({ ...g, resolved_defects: g.resolved_defects.filter((id) => keep.has(String(id))) }))
    .filter((g) => g.resolved_defects.length);
  return {
    send: { ...call, defect_statuses, links: call.links.filter((l) => keep.has(String(l.partId))) },
    already, missing,
  };
}

/* After sending: read the report back. A 2xx says Motive took the
   request, not that the DVIR changed — the request envelope is the one
   thing here not verified against Motive's docs — so a link is only
   recorded as sent once the part reads back with the status we sent. */
export function confirmAgainstMotive(links, statusByPart) {
  const ok = [], not = [];
  for (const l of links) {
    const s = statusByPart.get(String(l.partId));
    if (s && s.status === l.want) ok.push(l);
    else not.push({ ...l, motiveStatus: s ? s.status : "(not on the report)" });
  }
  return { ok, not };
}

/* Which repaired defects Motive now holds as dealt with on every DVIR
   they were written up on, so they can close here.

   The nightly sync closes a defect when it sees Motive close it, but it
   only reads a fortnight of DVIRs; a repair sent for an older write-up
   would sit on "waiting to be closed in Motive" for ever. Motive's own
   read-back is the same evidence the sync would have used, so once
   every link of a repaired defect is confirmed, it closes. A defect with
   any link not yet confirmed stays open. */
export function closableAfterSend(links = [], defectsById = new Map()) {
  const byDefect = new Map();
  for (const l of links) {
    if (!byDefect.has(l.defect_id)) byDefect.set(l.defect_id, []);
    byDefect.get(l.defect_id).push(l);
  }
  const out = [];
  for (const [id, ls] of byDefect) {
    const d = defectsById.get(id);
    if (!d || d.state !== "repaired") continue;
    if (ls.length && ls.every((l) => l.sent_status === "repaired" || l.sent_status === "no_repair_needed")) out.push(d);
  }
  return out;
}

/* Who a repair is credited to on the DVIR.

   The app records a repair under whoever was signed in, which is
   sometimes a name and sometimes an email address. A DVIR wants a
   mechanic's name. An email is turned into the mechanic it belongs to —
   by the email on file, or by an address that spells exactly one
   mechanic's name (tyler_coffey@ is Tyler Coffey) — and an address that
   matches nobody is refused rather than written on a federal record as
   somebody's name. Exact matches only: Dylan and Dillon are two people. */
export function whoRepaired(repairedBy, roster = []) {
  const raw = String(repairedBy || "").trim();
  if (!raw) return null;
  const low = raw.toLowerCase();
  const norm = (x) => String(x || "").trim().toLowerCase().replace(/\s+/g, " ");
  const out = (m) => ({ name: m.name, motiveId: m.motive_user_id ? Number(m.motive_user_id) : null });
  const byName = roster.find((m) => norm(m.name) === norm(raw));
  if (byName) return out(byName);
  if (!raw.includes("@")) return { name: raw, motiveId: null };
  const byEmail = roster.find((m) => norm(m.email) === low);
  if (byEmail) return out(byEmail);
  const spelled = low.split("@")[0].replace(/[._-]+/g, " ").trim();
  const byLocal = roster.filter((m) => norm(m.name) === spelled);
  return byLocal.length === 1 ? out(byLocal[0]) : null;
}

/* Which DVIR links have drifted from what the shop holds.

   Kept as a plain function over two lists rather than a PostgREST
   embedded filter. The query it replaces would have been one round trip,
   but `!inner` with a filter on the embedded table is a shape nothing
   else in this codebase uses and that nothing here can exercise — and
   the failure mode of getting it subtly wrong is sending the wrong
   defect to a federal record. Two small reads and a join in memory is
   the same answer, provably. */
export function pickPending(links, defectsById, { maxAttempts = 3, from = null,
                                                  now = Date.now(), quietMs = 0 } = {}) {
  const out = [];
  /* Repairs recorded before the write-back was switched on stay out of
     it: they were never meant to be certified to Motive in a batch, and
     somebody may have closed them there by hand. Counted, not dropped
     silently, so the dry run says how many are being held back. */
  const fromMs = from ? Date.parse(from) : null;
  let heldBack = 0;
  for (const l of links) {
    if ((l.attempts || 0) >= maxAttempts) continue;
    /* Tried a moment ago: leave it. Netlify starts a long scheduled run
       again when it stops waiting for it, and without this one night's
       run spent all three attempts on every link at once. */
    if (quietMs && l.last_tried_at && now - Date.parse(l.last_tried_at) < quietMs) continue;
    const d = defectsById.get(l.defect_id);
    if (!d || d.source !== "motive") continue;

    /* Never sent, and the shop says it is fixed. */
    if (!l.sent_status && d.state === "repaired") {
      const at = d.repaired_at ? Date.parse(d.repaired_at) : NaN;
      if (fromMs != null && !(at >= fromMs)) { heldBack++; continue; }
      out.push({ link: l, defect: d, want: "repaired" });
      continue;
    }
    /* We told Motive it was fixed and it is back on the queue. */
    if (l.sent_status === "repaired" && (d.state === "open" || d.state === "claimed"))
      out.push({ link: l, defect: d, want: "open" });
    /* Everything else agrees, or is closed, and is left alone. */
  }
  out.heldBack = heldBack;
  return out;
}

/* What to send, worked out without touching the network so it can be
   tested and so a dry run shows the exact payload.

   Two directions, because both are true statements about a truck:

     repaired — the app holds the fault as fixed, and Motive has not been
                told yet.
     open     — we told Motive it was fixed and the shop has since put it
                back on the queue. Leaving "repaired" standing on the
                DVIR after that is the one outcome worth more than a bit
                of extra code: it is a federal record saying a fault was
                certified fixed when the people who would know say it
                is not.

   One PUT per report, because that is what the endpoint addresses.
   Inside it, one defect_statuses entry per (mechanic, note, status)
   pair: two mechanics who fixed two faults on the same DVIR each get
   their own name against their own parts rather than one being credited
   with both. */
export function planResolve(pending, { mechanics = new Map(), roster = null, limit = 25,
                                      now = new Date().toISOString(), haul = null } = {}) {
  const calls = [];
  const skipped = [];
  const byReport = new Map();
  const people = roster || [...mechanics].map(([name, id]) => ({ name, motive_user_id: id }));

  for (let p of pending) {
    /* Belt and braces. runResolve already asks the database for exactly
       these, but this is the last point before a write to a DOT record,
       and a query that quietly widened is not something to find out
       about afterwards. */
    if (p.source !== "motive") { skipped.push({ ...p, why: "not a Motive defect" }); continue; }
    /* No list means no sending: the safe way for a missing list to fail. */
    if (!isHaulUnit(p.unit, haul)) { skipped.push({ ...p, why: "not a Haul Division truck" }); continue; }
    if (!p.partId || !p.logId) { skipped.push({ ...p, why: "no Motive ids" }); continue; }
    if (p.want === "repaired") {
      if (p.state !== "repaired") { skipped.push({ ...p, why: `state is ${p.state}` }); continue; }
      if (!p.repairedBy) { skipped.push({ ...p, why: "nobody is recorded as having repaired it" }); continue; }
      const who = whoRepaired(p.repairedBy, people);
      if (!who) {
        skipped.push({ ...p, why: `repaired by ${p.repairedBy}, which matches no mechanic on file — a DVIR needs a name` });
        continue;
      }
      p = { ...p, repairedBy: who.name, repairedById: who.motiveId };
    } else if (p.want === "open") {
      if (p.state === "repaired") { skipped.push({ ...p, why: "repaired again before the reopen was sent" }); continue; }
    } else {
      skipped.push({ ...p, why: `not a status this sends: ${p.want}` });
      continue;
    }

    if (!byReport.has(p.logId)) byReport.set(p.logId, []);
    byReport.get(p.logId).push(p);
  }

  for (const [logId, rows] of byReport) {
    if (calls.length >= limit) break;
    const groups = new Map();
    for (const p of rows) {
      /* On a reopen the repair details are gone from the defect — the
         app clears them, because leaving a repaired_by on something that
         is not repaired would be a lie. The name that went to Motive is
         kept on the link instead, so the correction carries the same
         signature as the claim it withdraws. */
      const who = p.want === "open" ? (p.sentBy || p.repairedBy || "Shop") : p.repairedBy;
      const note = p.want === "open"
        ? "Reopened in the shop — the fault is still present."
        : ((p.repairNote || "").trim() || "Repaired");
      /* When the mechanic recorded it, which Motive requires on every
         entry. A reopen is said now. Part of the grouping, so two repairs
         at different times on one DVIR each carry their own. */
      const signedAt = p.want === "repaired" && p.repairedAt
        ? new Date(p.repairedAt).toISOString() : now;
      const gk = `${p.want}|${who}|${note}|${signedAt}`;
      if (!groups.has(gk)) {
        /* Sent when we know it. Most of the shop are Motive users, but
           the names do not always match — Dylan/Dillon, Isaah/Isiaih —
           so this is a stored mapping rather than a fuzzy match on a
           name, which would credit the wrong person. */
        const id = p.want === "repaired" ? p.repairedById : (whoRepaired(who, people) || {}).motiveId;
        groups.set(gk, {
          /* Motive's name for the mechanic's user id is resolver_id; it
             answered "defect_statuses is invalid" to every entry sent
             as mechanic_id. */
          ...(id ? { resolver_id: id } : {}),
          mechanic_name: who,
          mechanic_note: note,
          mechanic_signed_at: signedAt,
          status: p.want,
          resolved_defects: [],
        });
      }
      groups.get(gk).resolved_defects.push(p.partId);
    }
    calls.push({
      logId,
      reportId: rows[0].reportId || null,
      motiveVehicleId: rows[0].motiveVehicleId || null,
      unit: rows[0].unit,
      date: rows[0].reportedOn,
      /* Carried per link, because one PUT can be half repairs and half
         reopens and each row has to be stamped with what it actually
         said. */
      links: rows.map((r) => ({ id: r.linkId, partId: r.partId, want: r.want, by: r.want === "open"
        ? (r.sentBy || r.repairedBy || "Shop") : r.repairedBy })),
      defect_statuses: [...groups.values()],
    });
  }
  return { calls, skipped };
}

export { RESOLVE_STATUS };
