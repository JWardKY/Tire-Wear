/* The Motive sync logic, tested without Motive.

   Everything that decides what gets written is a pure function over
   fixtures here, which is the point of keeping it separate from the
   fetching: the interesting failures are all in the deciding, and they
   are the ones that would quietly corrupt real data.

   Run:  node scripts/test-motive.mjs
*/
import { planOdometer, planDefects, planClosuresFromParts, planResolve as planResolve0, pickPending,
  CLOSE_GUARD, haulFromGroups } from "../netlify/functions/lib/motive.mjs";
import { planHaul } from "../netlify/functions/lib/sync.mjs";
import { compareOdometers } from "../netlify/functions/lib/motive.mjs";
import { makeChecks, report } from "./_testkit.mjs";

const { state, is, truthy } = makeChecks();

const VEH = [
  { id: "v1", number: "DT-882", motive_vehicle_id: 101, active: true, motive_haul: true },
  { id: "v2", number: "DT-901", motive_vehicle_id: 102, active: true, motive_haul: true },
  { id: "v3", number: "HT-140", motive_vehicle_id: null, active: true, motive_haul: true },
];
/* The write-back only ever sends for these. */
const HAUL = new Set(["DT-882", "DT-867", "DT-866", "DT-901"]);
const planResolve = (p, o = {}) => planResolve0(p, { haul: HAUL, ...o });
const at = (d) => `${d}T12:00:00Z`;
const pendOf = (over = {}) => ({
  linkId: "l1", logId: 1, partId: 2, reportId: 3, unit: "DT-882", reportedOn: "2026-09-04",
  motiveVehicleId: 101, defectKey: "motive:1:2", category: "Other", state: "repaired",
  source: "motive", want: "repaired", repairedBy: "Alex Oswald", repairNote: "x", sentBy: null, ...over,
});

/* ── Odometer ─────────────────────────────────────────────────── */

{
  const motive = [
    { motiveId: 101, number: "DT-882", odometer: 412350.4, trueOdometer: 160274, at: at("2026-08-27") },
    { motiveId: 102, number: "DT-901", odometer: 88000, trueOdometer: 87990, at: at("2026-08-27") },
    { motiveId: 999, number: "GHOST-1", odometer: 5, trueOdometer: 5, at: at("2026-08-27") },
  ];
  const latest = new Map([["v1", 412000]]);
  const p = planOdometer(motive, VEH, latest);

  is(p.write.length, 2, "two trucks matched by their Motive id");
  is(p.unmatched.length, 1, "a Motive truck we do not have is reported, not guessed at");
  is(p.unmatched[0].number, "GHOST-1", "and it says which one");
  is(p.write[0].odometer, 412350, "the reading is rounded to a whole mile");
  is(p.write[0].source, "motive", "and marked as coming from Motive");
  is(p.write[0].reading_date, "2026-08-27", "dated from Motive's own timestamp");
  is(p.write[0]._gain, 350, "the gain since our last reading is reported");
  is(p.write[1]._gain, null, "a truck with no previous reading has no gain");
}

{
  /* The one that matters. Our tire math subtracts a mounted odometer from
     a current one, so a reading that goes backwards produces negative
     miles run and a wear rate that is nonsense. */
  const motive = [
    { motiveId: 101, number: "DT-882", odometer: 160274, trueOdometer: 160274, at: at("2026-08-27") },
  ];
  const p = planOdometer(motive, VEH, new Map([["v1", 412000]]));
  is(p.write.length, 0, "a reading below what we already have is NOT written");
  is(p.backwards.length, 1, "it is reported instead");
  is(p.backwards[0].weHave, 412000, "saying what we hold");
  is(p.backwards[0].motiveSays, 160274, "and what Motive claimed");
}

{
  const motive = [
    { motiveId: 101, number: "DT-882", odometer: 412000, trueOdometer: 412000, at: at("2026-08-27") },
  ];
  const p = planOdometer(motive, VEH, new Map([["v1", 412000]]));
  is(p.write.length, 1, "a reading equal to what we have is allowed through");
  truthy(p.backwards.length === 0, "and is not treated as going backwards");
}

{
  const motive = [{ motiveId: 101, number: "DT-882", odometer: null, trueOdometer: null, at: at("2026-08-27") }];
  const p = planOdometer(motive, VEH, new Map());
  is(p.write.length, 0, "a truck with no odometer at all is skipped");
  is(p.noReading.length, 1, "and counted");
}

{
  const motive = [{ motiveId: 101, number: "DT-882", odometer: 1, trueOdometer: 999, at: at("2026-08-27") }];
  const p = planOdometer(motive, VEH, new Map(), "true_odometer");
  is(p.write[0].odometer, 999, "asking for true_odometer uses that field instead");
}

{
  const motive = [{ motiveId: 101, number: "DT-882", odometer: 412350, trueOdometer: 160274, at: at("2026-08-27") }];
  const rows = compareOdometers(motive, VEH, new Map([["v1", 412000]]));
  is(rows.length, 1, "the field comparison only covers trucks we can check");
  is(rows[0].offBy, 350, "the dash reading is 350 off ours");
  is(rows[0].trueOffBy, -251726, "and the calibrated one is wildly off, which is the point");
}

{
  const motive = [{ motiveId: 101, number: "DT-882", odometer: 5, trueOdometer: 5, at: null }];
  const p = planOdometer(motive, VEH, new Map());
  truthy(/^\d{4}-\d{2}-\d{2}$/.test(p.write[0].reading_date),
         "a missing Motive timestamp falls back to today rather than writing null");
}

/* ── Defects ──────────────────────────────────────────────────── */

const d = (o) => ({
  key: "motive:1:1", motiveVehicleId: 101, unit: "DT-882",
  date: "2026-08-20", category: "Mirrors", note: "cracked",
  driver: "Jason Ward", unsafe: false, ...o,
});

{
  const p = planDefects([d({})], VEH, []);
  is(p.create.length, 1, "a new defect is created");
  is(p.create[0].vehicle_id, "v1", "matched to our truck by Motive id");
  is(p.create[0].unit_number, "DT-882", "with our unit number, not Motive's string");
  is(p.create[0].source, "motive", "marked as coming from Motive");
  is(p.create[0].state, "open", "and open");
  truthy(p.create[0].defect_key.startsWith("motive:"),
         "keyed so it can never collide with a hand-logged defect");
}

{
  const existing = [{ id: "d1", defect_key: "motive:1:1", unit_number: "DT-882",
                      category: "Mirrors", note: "cracked", state: "open", report_count: 1,
                      first_reported: "2026-08-20", last_reported: "2026-08-20" }];
  const p = planDefects([d({})], VEH, existing);
  is(p.create.length, 0, "the same defect key twice creates nothing");
  is(p.already.length, 1, "it is counted as already held");
}

{
  /* Motive gives a new id per inspection, so the same fault written up
     again arrives looking brand new. */
  const existing = [{ id: "d1", defect_key: "motive:1:1", unit_number: "DT-882",
                      category: "Mirrors", note: "cracked", state: "open", report_count: 1,
                      first_reported: "2026-08-20", last_reported: "2026-08-20" }];
  const p = planDefects([d({ key: "motive:2:7", date: "2026-08-25" })], VEH, existing);
  is(p.create.length, 0, "a repeat of an open fault does not open a second row");
  is(p.bump.length, 1, "it bumps the existing one");
  is(p.bump[0].report_count, 2, "counting the second report");
  is(p.bump[0].last_reported, "2026-08-25", "and moving the last-reported date");
  is(p.bump[0].first_reported, "2026-08-20", "while leaving first-reported alone");
}

{
  const existing = [{ id: "d1", defect_key: "motive:1:1", unit_number: "DT-882",
                      category: "Mirrors", note: "cracked", state: "repaired", report_count: 1,
                      first_reported: "2026-08-20", last_reported: "2026-08-20" }];
  const p = planDefects([d({ key: "motive:2:7", date: "2026-08-25" })], VEH, existing);
  is(p.create.length, 1, "the same fault after a repair is a NEW job, not a reopening");
  is(p.bump.length, 0, "the repaired row is left alone");
}

{
  const existing = [{ id: "d1", defect_key: "motive:1:1", unit_number: "DT-882",
                      category: "Mirrors", note: "cracked", state: "open", report_count: 1,
                      first_reported: "2026-08-20", last_reported: "2026-08-20" }];
  const p = planDefects([d({ key: "motive:2:7", date: "2026-08-25", unsafe: true })], VEH, existing);
  is(p.bump[0].safety, "unsafe", "an unsafe repeat upgrades a fault we had as minor");
  const back = planDefects([d({ key: "motive:3:9", date: "2026-08-26", unsafe: false })], VEH,
    [{ ...existing[0], severity: "major", safety: "unsafe" }]);
  truthy(!("safety" in back.bump[0]),
         "but a quieter later report never downgrades it back to safe");
}

{
  /* Two write-ups of one fault inside a single run, with nothing in the
     database yet. Must collapse to one insert, and must not emit an
     update against a row that has no id yet. */
  const p = planDefects([
    d({ key: "motive:1:1", date: "2026-08-20" }),
    d({ key: "motive:2:7", date: "2026-08-25" }),
  ], VEH, []);
  is(p.create.length, 1, "two reports of one fault in one run make one row");
  is(p.bump.length, 0, "with no update against a row that does not exist yet");
  is(p.create[0].report_count, 2, "the count still reflects both");
  is(p.create[0].last_reported, "2026-08-25", "and the later date wins");
}

{
  const p = planDefects([d({ key: "a", date: "2026-08-25" }),
                         d({ key: "b", date: "2026-08-20" })], VEH, []);
  is(p.create[0].first_reported, "2026-08-20",
     "an out-of-order pair still keeps the earliest as first-reported");
  is(p.create[0].last_reported, "2026-08-25", "and the latest as last-reported");
  truthy(p.create[0].last_reported >= p.create[0].first_reported,
         "so the dates never trip the check constraint");
}

{
  const p = planDefects([d({ motiveVehicleId: 999, unit: "DT-1999" })], VEH, [],
    { haul: new Set(["DT-1999"]) });
  is(p.create[0]?.vehicle_id, null, "a haul truck Motive has that we have not added yet is still recorded");
  is(p.create[0]?.unit_number, "DT-1999", "under Motive's unit number, so it is not lost");
}

/* ── Only the Haul Division ───────────────────────────────────── */

{
  const p = planDefects([
    d({ key: "motive:1:1", motiveVehicleId: 999, unit: "LT-1143" }),
    d({ key: "motive:2:2", motiveVehicleId: 998, unit: "RL-3" }),
    d({ key: "motive:3:3", motiveVehicleId: 997, unit: "GHOST-1" }),
    d({ key: "motive:4:4", motiveVehicleId: null, unit: "HT-140" }),
  ], VEH, []);
  is(p.create.map((r) => r.unit_number).join(), "HT-140", "only the Haul Division's DVIRs come onto the board");
  is(p.otherDivision.length, 3, "the rest are counted and left in Motive");
  is(p.links.length, 1, "…and no DVIR link is kept for them");
}

{
  /* By Motive's group, not the unit number or the division column. */
  const fleet = [...VEH,
    { id: "v9", number: "DT-1813", motive_vehicle_id: 555, division: "OT", active: true, motive_haul: true },
    { id: "v8", number: "HT-746", motive_vehicle_id: 556, division: "HT", active: true, motive_haul: false },
    { id: "v7", number: "LT-1226", motive_vehicle_id: 557, division: "LT", active: true, motive_haul: true }];
  const p = planDefects([d({ key: "motive:5:5", motiveVehicleId: 555, unit: "DT-1813" }),
                         d({ key: "motive:6:6", motiveVehicleId: 556, unit: "HT-746" }),
                         d({ key: "motive:7:7", motiveVehicleId: 557, unit: "LT-1226" })], fleet, []);
  is(p.create.map((r) => r.unit_number).sort().join(), "DT-1813,LT-1226",
    "a haul truck filed under OT, and an LT in the haul group, come in; an HT truck outside it does not");
}

{
  const groups = [
    { group: { id: 74421, name: "Haul Division ", parent_id: null } },
    { group: { id: 170056, name: "Dump Trucks", parent_id: 74421 } },
    { group: { id: 170057, name: "Asphalt Tankers", parent_id: 74421 } },
    { group: { id: 9, name: "Sub of tankers", parent_id: 170057 } },
    { group: { id: 95070, name: "Construction", parent_id: null } },
  ];
  const vehicles = [
    { vehicle: { id: 1, number: "DT-882", group_ids: [170056] } },
    { vehicle: { id: 2, number: "HT-1119", group_ids: [9] } },
    { vehicle: { id: 3, number: "HT-746", group_ids: [95070] } },
    { vehicle: { id: 4, number: "DT-807", group_ids: [170056, 74421] } },
  ];
  const h = haulFromGroups(groups, vehicles);
  is([...h.numbers].sort().join(), "DT-807,DT-882,HT-1119", "the group and everything under it, at any depth");
  is(h.ids.has("3"), false, "a truck in another division is not in it");
  is(haulFromGroups(groups.slice(1), vehicles), null, "no Haul Division group is no answer, not an empty fleet");

  const fleet = Array.from({ length: 20 }, (_, i) =>
    ({ id: `v${i}`, number: `DT-${900 + i}`, motive_vehicle_id: 100 + i, motive_haul: true }));
  const keep = planHaul(fleet, { ids: new Set(fleet.slice(0, 19).map((v) => String(v.motive_vehicle_id))), numbers: new Set() });
  is(keep.source, "motive", "a normal day's group is used");
  is(keep.changes.map((c) => `${c.number}:${c.motive_haul}`).join(), "DT-919:false", "…and only what changed is written");
  const drop = planHaul(fleet, { ids: new Set(["100", "101"]), numbers: new Set() });
  is(drop.source, "saved", "a group that would drop most of the fleet is not believed");
  truthy(/not applied/.test(drop.refused || "") && drop.changes.length === 0, "…nothing is changed, and it says why");
  is(drop.haul.size, 20, "…and yesterday's marks are used");
  is(planHaul(fleet, null).source, "saved", "no group read, yesterday's marks");
}

{
  const p = planResolve([pendOf({ unit: "LT-512" })]);
  is(p.calls.length, 0, "a repair on a truck outside the Haul Division is never sent to Motive");
  truthy(p.skipped[0]?.why === "not a Haul Division truck", "…and the dry run says so");
}

{
  const p = planDefects([d({ category: "  mirrors  " })], VEH,
    [{ id: "d1", defect_key: "x", unit_number: "DT-882", category: "Mirrors",
       note: "cracked", state: "open", report_count: 1,
       first_reported: "2026-08-20", last_reported: "2026-08-20" }]);
  is(p.bump.length, 1, "category matching ignores case and stray spacing");
}


/* ── Talking to Motive, with fetch stubbed ────────────────────── */

const { fetchVehicleOdometers, fetchInspectionDefects } =
  await import("../netlify/functions/lib/motive.mjs");

const stub = (handler) => { globalThis.fetch = async (u) => handler(new URL(u)); };
const ok = (body) => new Response(JSON.stringify(body), { status: 200 });

{
  /* 134 trucks against a default page size of 25 is the whole point:
     taking the first page would sync a quarter of the fleet and look
     like it worked. */
  const fleet = Array.from({ length: 134 }, (_, i) => ({
    vehicle: { id: 1000 + i, number: `T-${i}`, odometer: 1000 + i,
               true_odometer: 900 + i, current_location: { located_at: at("2026-08-27") } },
  }));
  let pages = 0, sawKey = null, sawUnits = null;
  stub((u) => {
    pages++;
    sawKey = "set";
    const per = Number(u.searchParams.get("per_page"));
    const page = Number(u.searchParams.get("page_no"));
    return ok({ vehicles: fleet.slice((page - 1) * per, page * per) });
  });
  const got = await fetchVehicleOdometers("k");
  is(got.length, 134, "every truck comes back, not just the first page");
  is(pages, 2, "which took two pages of 100");
  is(got[0].motiveId, 1000, "the id is unwrapped from the vehicle envelope");
  is(got[0].odometer, 1000, "as is the odometer");
  is(got[133].number, "T-133", "and the last page is not dropped");
}

{
  /* An exact multiple of the page size must still terminate. */
  const fleet = Array.from({ length: 200 }, (_, i) => ({ vehicle: { id: i, number: `T-${i}`, odometer: i } }));
  let pages = 0;
  stub((u) => {
    pages++;
    const page = Number(u.searchParams.get("page_no"));
    return ok({ vehicles: fleet.slice((page - 1) * 100, page * 100) });
  });
  const got = await fetchVehicleOdometers("k");
  is(got.length, 200, "a fleet that is an exact multiple of the page size reads fully");
  is(pages, 3, "stopping on the first short page rather than looping");
}

{
  let headers = null;
  globalThis.fetch = async (u, opt) => { headers = opt.headers; return ok({ vehicles: [] }); };
  await fetchVehicleOdometers("secret-key");
  is(headers["X-API-Key"], "secret-key", "the key goes in X-API-Key, as Motive documents");
  is(headers["X-Metric-Units"], "false",
     "and units are pinned to imperial — km would read as 1.6x the miles");
}

{
  stub(() => new Response('{"error":"The access token is invalid"}', { status: 401 }));
  let msg = "";
  try { await fetchVehicleOdometers("bad"); } catch (e) { msg = e.message; }
  truthy(msg.includes("401"), "a 401 throws rather than returning an empty fleet");
  truthy(msg.includes("access token is invalid"),
         "and carries Motive's own words, so the cause is not guessed at");
}

{
  stub(() => new Response("<html>gateway timeout</html>", { status: 200 }));
  let msg = "";
  try { await fetchVehicleOdometers("k"); } catch (e) { msg = e.message; }
  truthy(msg.includes("not JSON"), "an HTML error page throws instead of parsing to nothing");
}

{
  /* The real shape, taken from an actual response. Every field sits one
     level lower than Motive documents it, and most of the "defects" are
     checklist lines that were inspected and found fine. */
  stub(() => ok({ inspection_reports: [{
    inspection_report: {
      log_id: 2413521978,
      date: "2026-08-26",
      time: "2026-08-26T20:24:13Z",
      vehicle_number: "DT-899",
      location: "Interstate Dr, Lexington, KY, US",
      status: "resolved",
      inspection_type: "post_trip",
      defects: [
        { defect: { id: 1, category: "Other", notes: "Broken board mount.", type: "minor", area: "tractor" } },
        { defect: { id: 2, category: "Air Lines", notes: null, type: "none", area: "tractor" } },
        { defect: { id: 3, category: "Battery", notes: null, type: "none", area: "tractor" } },
        { defect: { id: 4, category: "Brakes", notes: "grinding", type: "major", area: "tractor" } },
      ],
    },
  }] }));
  const got = await fetchInspectionDefects("k", "2026-08-01");
  is(got.length, 2, "only real defects come through, not the whole checklist");
  is(got.checklistLines, 2, "and the clean lines are counted, not silently dropped");
  is(got[0].key, "motive:2413521978:1", "keyed on log_id, which is what the report calls its id");
  is(got[0].category, "Other", "the category is read from inside the defect envelope");
  is(got[0].note, "Broken board mount.", "as are the notes");
  is(got[0].unit, "DT-899", "the unit comes from vehicle_number — there is no vehicle object");
  is(got[0].where, "Interstate Dr, Lexington, KY, US", "and the inspection location is kept");
  is(got[0].unsafe, false, "a minor defect is not unsafe");
  is(got[1].unsafe, true, "a major one is");
  is(got[0].date, "2026-08-26", "dated from the report");
  is(got[0].reportStatus, "resolved", "and carries the DVIR's own state");
  is(got[1].reportStatus, "resolved", "on every defect off that report, not just the first");
}

{
  /* The bug the first live dry run found. Motive answers 400 to a status
     it does not accept, and because the closing read ran before any
     write, it took the whole defect import down with it — a feature that
     was never verified would have stopped new defects landing at all.

     So: whatever status this asks for has to be one Motive takes. */
  const MOTIVE_TAKES = new Set(["all", "with_defects", "with_no_defects",
                                "with_signature_missing", "unknown",
                                "harmless", "corrected"]);
  truthy(!MOTIVE_TAKES.has("open"),
         "\"open\" is not a status filter Motive accepts — it is a value the report FIELD takes");
  let asked = null;
  stub((url) => { asked = url.searchParams.get("status");
                  return ok({ inspection_reports: [] }); });
  await fetchInspectionDefects("k", "2026-08-01");
  truthy(MOTIVE_TAKES.has(asked),
         `the defect feed asks for a status Motive accepts, not "${asked}"`);
}

{
  stub(() => ok({ inspection_reports: [{ inspection_report: {
    log_id: 9, date: "2026-08-26", vehicle_number: "DT-899",
    status: "with_defects",
    defects: [{ defect: { id: 1, category: "Tires", notes: null, type: "none" } }],
  } }] }));
  const got = await fetchInspectionDefects("k", "2026-08-01");
  is(got.length, 0,
     "a report whose every line is clean yields nothing, whatever its status says");
}

/* ── Matching and splitting, on the real shape ─────────────────── */

{
  /* No vehicle id in an inspection report, so the unit number has to
     carry the match on its own. */
  const p = planDefects(
    [{ key: "motive:1:1", motiveVehicleId: null, unit: " dt-882 ",
       date: "2026-08-20", category: "Brakes", note: "soft", unsafe: false }],
    VEH, []);
  is(p.create[0].vehicle_id, "v1", "matched by unit number, case and spacing ignored");
  is(p.create[0].unit_number, "DT-882", "and stored under our spelling of it");
}

{
  /* The one that matters. Motive's commonest category is "Other", where
     the note is the only thing saying which fault it is. */
  const base = { motiveVehicleId: 101, unit: "DT-882", date: "2026-08-20",
                 category: "Other", unsafe: false };
  const p = planDefects([
    { ...base, key: "motive:1:1", note: "Broken board mount, left rear" },
    { ...base, key: "motive:1:2", note: "Cracked mirror" },
  ], VEH, []);
  is(p.create.length, 2,
     "two different 'Other' faults on one truck stay two defects");
}

{
  const base = { motiveVehicleId: 101, unit: "DT-882", category: "Other",
                 note: "Broken board mount", unsafe: false };
  const p = planDefects([
    { ...base, key: "motive:1:1", date: "2026-08-20" },
    { ...base, key: "motive:2:9", date: "2026-08-25" },
  ], VEH, []);
  is(p.create.length, 1, "but the same one written up twice is still one defect");
  is(p.create[0].report_count, 2, "reported twice");
}


/* ── Closing a defect when Motive says it is dealt with ───────────
   Jason's rule 1. The whole risk here is closing something that is
   actually still open on a truck, so most of these are about refusing
   to act rather than acting. */
{
  const def = (over = {}) => ({
    id: "d1", defect_key: "motive:1:1", unit_number: "DT-882",
    category: "Brakes", note: "grinding", state: "open", source: "motive",
    first_reported: "2026-08-10", last_reported: "2026-08-10", ...over,
  });
  const link = (defectId, logId, partId) =>
    ({ defect_id: defectId, log_id: logId, part_id: partId });
  const feed = (entries) => new Map(entries.map(([k, v]) => [k, v]));

  /* The one that made this rule what it is: HT-1373 report 10954864043
     comes back "resolved" while its defect part is still "open". */
  {
    const p = planClosuresFromParts(
      feed([["1:1", { status: "open", hasMechanic: false }]]),
      [link("d1", 1, 1)], [def()]);
    is(p.close.length, 0, "a part Motive still calls open is left alone");
    is(p.candidates, 1, "but it was considered");
    is(p.statusSeen.open, 1, "and the status it actually returned is reported");
  }

  {
    const p = planClosuresFromParts(
      feed([["1:1", { status: "repaired", hasMechanic: true }]]),
      [link("d1", 1, 1)], [def()]);
    is(p.close.length, 1, "a part Motive no longer calls open closes the defect");
    is(p.close[0].motiveStatus, "repaired", "saying what Motive called it");
  }

  {
    /* The rule is positive: anything but open means dealt with, so a
       value nobody has seen yet still works. */
    const p = planClosuresFromParts(
      feed([["1:1", { status: "some_value_nobody_has_seen", hasMechanic: false }]]),
      [link("d1", 1, 1)], [def()]);
    is(p.close.length, 1, "an unseen status is dealt with, not still open forever");
  }

  {
    const p = planClosuresFromParts(
      feed([["1:1", { status: "good", hasMechanic: false }]]),
      [link("d1", 1, 1)], [def()]);
    is(p.close.length, 0, "a defect part coming back 'good' is a contradiction, not a repair");
  }

  {
    const p = planClosuresFromParts(
      feed([["1:1", { status: "good", hasMechanic: true }]]),
      [link("d1", 1, 1)], [def()]);
    is(p.close.length, 1, "unless a mechanic's details are on it, which is a real sign-off");
  }

  {
    const p = planClosuresFromParts(
      feed([["1:1", { status: null, hasMechanic: false }]]),
      [link("d1", 1, 1)], [def()]);
    is(p.close.length, 0, "no status means no opinion");
  }

  {
    /* Absence closes nothing. This is the whole difference from the
       version that read a feed and closed what was missing from it. */
    const p = planClosuresFromParts(feed([]), [link("d1", 1, 1)], [def()]);
    is(p.close.length, 0, "a part the feed did not return closes nothing");
    is(p.partsSeen, 0, "and the empty feed is visible in the numbers");
  }

  {
    const p = planClosuresFromParts(
      feed([["1:1", { status: "repaired", hasMechanic: true }]]),
      [link("d1", 1, 1)], [def({ source: "manual" })]);
    is(p.close.length, 0, "a hand-logged defect is never closed by Motive");
    is(p.candidates, 0, "and is not even a candidate");
  }

  {
    const p = planClosuresFromParts(
      feed([["1:1", { status: "repaired", hasMechanic: true }]]),
      [link("d1", 1, 1)], [def({ state: "closed" })]);
    is(p.close.length, 0, "an already-closed defect is not closed twice");
  }

  {
    const p = planClosuresFromParts(
      feed([["1:1", { status: "repaired", hasMechanic: true }]]),
      [link("d1", 1, 1)], [def({ state: "repaired" })]);
    is(p.close.length, 1, "a repaired defect closes when Motive agrees");
    truthy(p.close[0].wasRepaired, "and is reported as the repair loop finishing");
  }

  /* ── The same fault, written up twice, resolved once ────────────
     DT-866, 2026-09-23. The passenger headlight was written up on the
     9:24 pre-trip and again on the post-trip that evening. Alex Oswald
     fixed it — "Had a broken wire, wire has been repaired" — and signed
     off the POST-TRIP's part. Motive then marked the pre-trip report
     "resolved" at the report level while leaving its own part "open".
     Nine days later the truck was fixed, Motive's own screen said
     Repaired, and our board still showed the job.

     Everything in this block is about closing that without reopening
     the hole the report status was kept out of the rule to avoid. */
  {
    const headlight = (over = {}) => ({
      status: "open", hasMechanic: false, reportStatus: "resolved",
      unit: "DT-866", category: "Headlights", notes: "Passenger headlight out",
      date: "2026-09-23", logId: 2459255763, partId: 5852608352, ...over,
    });
    /* The post-trip's part: same truck, same category, actually signed
       off by a named mechanic. */
    const fixedElsewhere = (over = {}) => ({
      status: "repaired", hasMechanic: true, reportStatus: "resolved",
      unit: "DT-866", category: "Headlights", notes: "Passenger ",
      date: "2026-09-23", logId: 2459255763, partId: 5856157053, ...over,
    });
    const ours = (over = {}) => def({
      id: "dt866", defect_key: "motive:2459255763:5852608352",
      unit_number: "DT-866", category: "Headlights", note: "Passenger headlight out",
      first_reported: "2026-09-23", last_reported: "2026-09-23", ...over,
    });
    const both = (a = {}, b = {}) => feed([
      ["2459255763:5852608352", headlight(a)],
      ["2459255763:5856157053", fixedElsewhere(b)],
    ]);
    const myLink = [link("dt866", 2459255763, 5852608352)];

    {
      const p = planClosuresFromParts(both(), myLink, [ours()]);
      is(p.close.length, 1, "a fault fixed on the other DVIR it was written up on closes");
      is(p.closedBySibling, 1, "and is counted as having come the second way");
      truthy(/5856157053/.test(p.close[0].viaSibling || ""),
        "naming the DVIR it was actually fixed on");
    }

    /* The rule this must not break. HT-1373 report 10954864043 reads
       "resolved" while its part is open and the check-engine light is
       still on the truck. Nothing on that truck was repaired by
       anybody, so there is nothing to corroborate the report status
       and it stays open. */
    {
      const p = planClosuresFromParts(
        feed([["1:1", { status: "open", hasMechanic: false, reportStatus: "resolved",
          unit: "HT-1373", category: "Gauges & Warning Lights",
          notes: "Check engine and wrench light is on", date: "2026-09-11" }]]),
        [link("d1", 1, 1)],
        [def({ unit_number: "HT-1373", category: "Gauges & Warning Lights",
               first_reported: "2026-09-11" })]);
      is(p.close.length, 0, "a resolved report with nothing repaired anywhere closes nothing");
      is(p.closedBySibling, 0, "and nothing came the second way");
    }

    /* Each leg of the rule, removed one at a time. */
    {
      const p = planClosuresFromParts(both({ reportStatus: "open" }), myLink, [ours()]);
      is(p.close.length, 0, "if Motive has not finished with our own report, nothing closes");
    }
    {
      const p = planClosuresFromParts(both({}, { hasMechanic: false }), myLink, [ours()]);
      is(p.close.length, 0, "a repair with no mechanic on it is not a sign-off");
    }
    {
      const p = planClosuresFromParts(both({}, { status: "open" }), myLink, [ours()]);
      is(p.close.length, 0, "and a sibling still open is not a repair");
    }
    /* A sibling is weaker evidence than a fault's own part, so it is
       held to a stricter test: an actual repair, not merely a status
       that is not "open". A headlight inspected and found good on the
       post-trip says nothing about the one written up that morning,
       and neither does one marked as needing no repair. */
    {
      const p = planClosuresFromParts(both({}, { status: "good" }), myLink, [ours()]);
      is(p.close.length, 0, "a sibling inspected and found good is not a repair");
    }
    {
      const p = planClosuresFromParts(
        both({}, { status: "no_repair_needed" }), myLink, [ours()]);
      is(p.close.length, 0, "nor is one somebody decided needed no repair");
    }
    {
      const p = planClosuresFromParts(
        both({}, { status: "some_value_nobody_has_seen" }), myLink, [ours()]);
      is(p.close.length, 0, "nor a status nobody has seen before");
    }
    {
      const p = planClosuresFromParts(both({}, { status: "corrected" }), myLink, [ours()]);
      is(p.close.length, 1, "a corrected sibling is a repair by another name");
    }
    {
      const p = planClosuresFromParts(both({}, { unit: "DT-867" }), myLink, [ours()]);
      is(p.close.length, 0, "a repair on another truck is nothing to do with it");
    }
    {
      const p = planClosuresFromParts(both({}, { category: "Mirrors" }), myLink, [ours()]);
      is(p.close.length, 0, "nor one to another part of the same truck");
    }

    /* The recurrence. The headlight is fixed in September; it fails
       again in November and is written up afresh. September's repair
       must not close November's fault. */
    {
      const p = planClosuresFromParts(
        both({ date: "2026-11-20" }), myLink,
        [ours({ first_reported: "2026-11-20", last_reported: "2026-11-20" })]);
      is(p.close.length, 0, "a repair from before the fault was written up closes nothing");
    }
    {
      const p = planClosuresFromParts(
        both({}, { date: "2026-10-28" }), myLink, [ours()]);
      is(p.close.length, 0, "nor one more than a month after it");
    }
    {
      const p = planClosuresFromParts(
        both({}, { date: "2026-10-20" }), myLink, [ours()]);
      is(p.close.length, 1, "but one inside the month does");
    }

    /* "Other" is Motive's commonest category and means nothing on its
       own — the note IS the fault there, which is why planDefects
       splits on it. DT-871 is the live case: "Check rear end grease"
       open, "Check fluid and tighten bolts" repaired five days later.
       Those may be the same job and may not, and merging them would
       lose a real defect. */
    {
      const p = planClosuresFromParts(
        both({ category: "Other", notes: "Check rear end grease" },
             { category: "Other", notes: "Check fluid and tighten bolts" }),
        myLink, [ours({ category: "Other", note: "Check rear end grease" })]);
      is(p.close.length, 0, "under Other, a different note is a different job");
    }
    {
      const p = planClosuresFromParts(
        both({ category: "Other", notes: "Check rear end grease" },
             { category: "Other", notes: "check rear end grease " }),
        myLink, [ours({ category: "Other", note: "Check rear end grease" })]);
      is(p.close.length, 1, "…and the same note, however it is spaced, is the same job");
    }

    /* A defect the shop has already marked repaired still closes this
       way, and is still reported as the loop finishing rather than as
       somebody else's doing. */
    {
      const p = planClosuresFromParts(both(), myLink, [ours({ state: "repaired" })]);
      is(p.close.length, 1, "a repaired defect closes on a sibling too");
      truthy(p.close[0].wasRepaired, "and is still reported as the repair loop finishing");
    }

    /* The straightforward rule still wins where it applies, and does
       not get labelled as the new one. */
    {
      const p = planClosuresFromParts(
        both({ status: "repaired", hasMechanic: true }), myLink, [ours()]);
      is(p.close.length, 1, "a fault resolved on its own DVIR still closes the first way");
      is(p.closedBySibling, 0, "and is not counted as a sibling closure");
      is(p.close[0].viaSibling, null, "nor labelled as one");
    }
  }

  {
    /* One fault, three mornings. Somebody dealt with it on one of them. */
    const p = planClosuresFromParts(
      feed([["1:1", { status: "open", hasMechanic: false }],
            ["2:2", { status: "repaired", hasMechanic: true }],
            ["3:3", { status: "open", hasMechanic: false }]]),
      [link("d1", 1, 1), link("d1", 2, 2), link("d1", 3, 3)], [def()]);
    is(p.close.length, 1, "one DVIR being dealt with finishes the job the shop sees");
    is(p.close[0].logId, 2, "and it says which report said so");
  }

  {
    const many = Array.from({ length: 10 }, (_, i) =>
      def({ id: `d${i}`, defect_key: `motive:${i}:${i}` }));
    const links = many.map((d, i) => link(d.id, i, i));
    const all = feed(many.map((_, i) => [`${i}:${i}`, { status: "repaired", hasMechanic: true }]));
    const p = planClosuresFromParts(all, links, many);
    is(p.close.length, 0, "closing nearly everything at once is refused");
    truthy(/feed problem/.test(p.refused || ""), "and named as the guard tripping");
  }

  {
    const many = Array.from({ length: 10 }, (_, i) =>
      def({ id: `d${i}`, defect_key: `motive:${i}:${i}` }));
    const links = many.map((d, i) => link(d.id, i, i));
    const three = feed([0, 1, 2].map((i) => [`${i}:${i}`, { status: "repaired", hasMechanic: true }]));
    const p = planClosuresFromParts(three, links, many);
    is(p.close.length, 3, "three of ten closing is a normal week and goes through");
    is(p.refused, null, "no refusal");
  }

  {
    /* A small run is not held to the ratio: two of two is fine when two
       is all there was. */
    const two = [def(), def({ id: "d2", defect_key: "motive:2:2" })];
    const links = [link("d1", 1, 1), link("d2", 2, 2)];
    const all = feed([["1:1", { status: "repaired", hasMechanic: true }],
                      ["2:2", { status: "repaired", hasMechanic: true }]]);
    const p = planClosuresFromParts(all, links, two);
    is(p.close.length, 2, "a tiny fleet-wide clear-out is not blocked by the ratio");
    truthy(CLOSE_GUARD.minToApplyRatio > 2, "because the ratio only applies above a floor");
  }
}

/* A closed defect must not be dragged back by a later report of the
   same fault — that would lose who fixed it and what they wrote. */
{
  const existing = [{ id: "d1", defect_key: "motive:1:1", unit_number: "DT-882",
                      category: "Brakes", note: "grinding", state: "closed",
                      source: "motive", report_count: 1,
                      first_reported: "2026-08-01", last_reported: "2026-08-01" }];
  const p = planDefects(
    [{ key: "motive:9:9", unit: "DT-882", category: "Brakes", note: "grinding",
       date: "2026-08-20", unsafe: false }],
    [{ id: "v1", number: "DT-882", motive_vehicle_id: null, active: true, motive_haul: true }],
    existing);
  is(p.bump.length, 0, "a new report of a closed fault does not reopen the closed row");
  is(p.create.length, 1, "it is a new defect instead");
}

/* ── Telling Motive a defect was repaired ─────────────────────── */

/* A pending row as runResolve builds them: one DVIR a fault was written
   up on, joined to the defect the shop holds. */
const pend = (over = {}) => ({
  linkId: "l1", logId: 2426508359, partId: 5708807065, reportId: 10955122615,
  unit: "DT-867", reportedOn: "2026-09-04", motiveVehicleId: 1251772,
  defectKey: "motive:2426508359:5708807065", category: "Other",
  state: "repaired", source: "motive", want: "repaired",
  repairedBy: "Alex Oswald", repairNote: "Recharged the system", sentBy: null,
  ...over,
});

{
  const p = planResolve([pend()], { mechanics: new Map([["Alex Oswald", 16956760]]) });
  is(p.calls.length, 1, "one report, one PUT");
  const c = p.calls[0];
  is(c.reportId, 10955122615, "addressed by the report id, not the log id");
  is(c.defect_statuses.length, 1, "one defect_statuses entry");
  const st = c.defect_statuses[0];
  is(st.status, "repaired", "sent as repaired");
  is(st.resolver_id, 16956760, "with the mechanic's Motive id, as resolver_id, when we have one");
  truthy(!("mechanic_id" in st), "…never as mechanic_id, which Motive refuses");
  is(st.mechanic_name, "Alex Oswald", "and always their name");
  is(st.mechanic_note, "Recharged the system", "carrying what they wrote");
  is(st.resolved_defects.length, 1, "against one inspected part");
  is(st.resolved_defects[0], 5708807065, "the part id out of the defect key");
}

{
  /* The guard that matters most: this writes to a federal record. */
  const p = planResolve([
    pend({ linkId: "a", state: "open" }),
    pend({ linkId: "b", state: "claimed", partId: 2 }),
    pend({ linkId: "c", source: "manual", partId: 3 }),
    pend({ linkId: "d", repairedBy: null, partId: 4 }),
    pend({ linkId: "e", partId: null }),
  ]);
  is(p.calls.length, 0, "nothing unrepaired, unattributed or not Motive's is ever sent");
  is(p.skipped.length, 5, "and every one of them is reported rather than dropped");
  truthy(p.skipped.some((x) => x.why === "not a Motive defect"),
         "a hand-logged defect is not Motive's to be told about");
  truthy(p.skipped.some((x) => x.why.includes("nobody is recorded")),
         "a repair with no mechanic on it certifies nothing");
}

{
  /* Two mechanics, one DVIR. Neither gets credited with the other's work. */
  const p = planResolve([
    pend({ linkId: "a", partId: 11, repairedBy: "Alex Oswald", repairNote: "Belt" }),
    pend({ linkId: "b", partId: 22, repairedBy: "Tyler Coffey", repairNote: "Mirror" }),
    pend({ linkId: "c", partId: 33, repairedBy: "Alex Oswald", repairNote: "Belt" }),
  ], { mechanics: new Map() });
  is(p.calls.length, 1, "still one PUT, because it is one report");
  is(p.calls[0].defect_statuses.length, 2, "but a defect_statuses entry each");
  const alex = p.calls[0].defect_statuses.find((x) => x.mechanic_name === "Alex Oswald");
  is(alex.resolved_defects.length, 2, "the two he fixed are grouped together");
  truthy(!("resolver_id" in alex),
         "and no Motive id is invented for a mechanic nobody has mapped");
}

{
  const p = planResolve([
    pend({ linkId: "a", logId: 1, partId: 11 }),
    pend({ linkId: "b", logId: 2, partId: 22 }),
  ]);
  is(p.calls.length, 2, "a fault written up on two DVIRs is sent to both");
}

{
  /* Withdrawing a repair we already certified. */
  const p = planResolve([pend({
    want: "open", state: "open", repairedBy: null, repairNote: null,
    sentBy: "Alex Oswald",
  })]);
  is(p.calls.length, 1, "a reopened defect goes back to Motive");
  const st = p.calls[0].defect_statuses[0];
  is(st.status, "open", "as open, not repaired");
  is(st.mechanic_name, "Alex Oswald",
     "under the name that claimed the repair, kept on the link after the defect cleared it");
  truthy(st.mechanic_note.includes("still present"), "saying why it is back");
}

{
  const p = planResolve([pend({ want: "open", state: "repaired", sentBy: "Alex Oswald" })]);
  is(p.calls.length, 0, "a defect repaired again before the reopen went out is not withdrawn");
}

{
  const p = planResolve([pend({ repairNote: "   " })]);
  is(p.calls[0].defect_statuses[0].mechanic_note, "Repaired",
     "an empty note still says something rather than going out blank");
}

{
  const many = Array.from({ length: 40 }, (_, i) =>
    pend({ linkId: `l${i}`, logId: 1000 + i, partId: i + 1 }));
  is(planResolve(many, { limit: 25 }).calls.length, 25, "the batch is capped");
}

/* ── Which links have drifted from what the shop holds ────────── */

{
  const D = new Map([
    ["d1", { id: "d1", source: "motive", state: "repaired", repaired_by: "Alex Oswald" }],
    ["d2", { id: "d2", source: "motive", state: "open" }],
    ["d3", { id: "d3", source: "motive", state: "closed" }],
    ["d4", { id: "d4", source: "manual", state: "repaired", repaired_by: "Alex Oswald" }],
  ]);
  const L = [
    { id: "a", defect_id: "d1", sent_status: null, attempts: 0 },
    { id: "b", defect_id: "d1", sent_status: "repaired", attempts: 0 },
    { id: "c", defect_id: "d2", sent_status: "repaired", attempts: 0 },
    { id: "d", defect_id: "d2", sent_status: null, attempts: 0 },
    { id: "e", defect_id: "d3", sent_status: null, attempts: 0 },
    { id: "f", defect_id: "d4", sent_status: null, attempts: 0 },
    { id: "g", defect_id: "d1", sent_status: null, attempts: 3 },
    { id: "h", defect_id: "missing", sent_status: null, attempts: 0 },
  ];
  const got = pickPending(L, D);
  const ids = got.map((x) => x.link.id).sort().join(",");
  is(ids, "a,c", "only the two that have actually drifted");
  is(got.find((x) => x.link.id === "a").want, "repaired", "a repair nobody has sent yet");
  is(got.find((x) => x.link.id === "c").want, "open",
     "and a repair Motive holds that the shop has put back on the queue");
  truthy(!got.some((x) => x.link.id === "b"),
         "a repair already sent is not sent again");
  truthy(!got.some((x) => x.link.id === "d"),
         "an open defect Motive was never told about needs no correction");
  truthy(!got.some((x) => x.link.id === "e"), "a closed defect is finished business");
  truthy(!got.some((x) => x.link.id === "f"), "a hand-logged defect is not Motive's");
  truthy(!got.some((x) => x.link.id === "g"), "a link that has failed its attempts stops trying");
  truthy(!got.some((x) => x.link.id === "h"), "a link with no defect behind it is ignored, not crashed on");
}

/* ── Which DVIRs a repair gets sent to ────────────────────────── */

{
  const d = (key, note, date) => ({
    key, motiveVehicleId: 101, unit: "DT-882", date, where: null,
    category: "Other", note, area: null, unsafe: false, reportStatus: "open",
  });
  const p = planDefects([
    d("motive:900:9001", "AC quit", "2026-08-25"),
    d("motive:901:9002", "AC quit", "2026-08-26"),
    d("motive:902:9003", "AC quit", "2026-08-27"),
  ], VEH, []);
  is(p.create.length, 1, "one fault written up three mornings is still one job");
  is(p.links.length, 3, "but all three DVIRs are recorded");
  is(p.links[0].part_id, 9001, "with the inspected-part id parsed back out of the key");
  is(p.links[2].log_id, 902, "and the report it was written up on");
  truthy(p.links.every((l) => l.owner_key === "motive:900:9001"),
         "all pointing at the one defect the shop sees");
}


report(state, true);
