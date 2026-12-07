/* DVIR photos and details, copied out of Motive.
   ─────────────────────────────────────────────────────────────────
   netlify/functions/lib/dvirPhotos.mjs with an in-memory database, a
   fake Motive and a fake photo host behind fetch. Needs no key.

   What matters: only Haul Division trucks; newest first; the photo is
   copied (not the link, which dies in fifteen minutes); a defect is
   marked checked whether or not it had a photo, so the backfill moves
   on; a DVIR that cannot be read is tried again, but not for ever; a
   driver somebody typed is never overwritten.

     node scripts/test-dvirphotos.mjs
*/
import { photoPlan, fromReport, defectPatch, photoPath, runPhotos, MAX_TRIES }
  from "../netlify/functions/lib/dvirPhotos.mjs";
import { makeChecks, report } from "./_testkit.mjs";

const { state, is, truthy } = makeChecks();

const def = (over = {}) => ({ id: "d1", defect_key: "motive:900:11", unit_number: "DT-1",
  source: "motive", first_reported: "2026-11-06", driver: null, photo_checked_at: null,
  photo_attempts: 0, ...over });

console.log("── which defects, in what order ──");
{
  const plan = photoPlan([
    def({ id: "old", defect_key: "motive:1:1", first_reported: "2026-08-24" }),
    def({ id: "new", defect_key: "motive:2:2", first_reported: "2026-12-03" }),
    def({ id: "lt", defect_key: "motive:3:3", unit_number: "LT-512", first_reported: "2026-12-04" }),
    def({ id: "done", defect_key: "motive:4:4", photo_checked_at: "2026-12-04T00:00:00Z" }),
    def({ id: "manual", defect_key: "manual:DT-1:123", source: "manual" }),
    def({ id: "stuck", defect_key: "motive:5:5", photo_attempts: MAX_TRIES }),
  ], [
    { defect_id: "new", log_id: 2, part_id: 2, reported_on: "2026-12-03" },
    { defect_id: "new", log_id: 7, part_id: 8, reported_on: "2026-12-04" },
  ], { haul: new Set(["DT-1"]) });
  is(plan.map((p) => p.defect.id).join(), "new,old", "newest first; only Haul Division, unchecked, Motive's");
  is(plan[0].tries.map((t) => `${t.log_id}:${t.part_id}`).join(), "2:2,7:8",
    "a defect's own DVIR is tried first, then the later write-ups of the same fault");
  is(photoPlan([def()], [], { limit: 0, haul: new Set(["DT-1"]) }).length, 0, "a run takes no more than its limit");
  is(photoPlan([def()], []).length, 0, "with no Haul Division list, nothing is looked at");
}

console.log("\n── reading a DVIR ──");
const REPORT = {
  id: 10987664953, log_id: 900, date: "2026-11-06", odometer: 3696, inspection_type: "post_trip",
  driver: { first_name: "Pat", last_name: "Testdriver" },
  inspected_parts: [
    { id: 10, status: "good", picture_url: "https://photos.example/tires.jpeg?sig=1" },
    { id: 11, status: "open", type: "minor", notes: "Flat tire", picture_url: "https://photos.example/flat.jpeg?sig=2" },
    { id: 12, status: "open", type: "minor", picture_url: null },
  ],
};
{
  const r = fromReport(REPORT, 11);
  is(r.pictureUrl, "https://photos.example/flat.jpeg?sig=2", "the defect's own photo, not another part's");
  is(r.driver, "Pat Testdriver", "who drove it");
  is(r.odometer, 3696, "the odometer on the inspection");
  is(r.inspectionType, "post_trip", "pre- or post-trip");
  is(fromReport(REPORT, 12).pictureUrl, null, "a part with no photo has none");
  is(fromReport(null, 11), null, "no report, nothing");
  is(defectPatch({ driver: "Typed By Hand" }, r, null, "T").driver, undefined, "a driver somebody typed is kept");
  is(defectPatch({ driver: null }, r, "p.jpg", "T").photo_path, "p.jpg", "the stored photo's path is recorded");
  is(photoPath("DT 1/../x", 900, 11), "DT_1_x/900-11.jpg", "the path cannot climb out of the truck's folder");
}

/* ── end to end ── */
function world() {
  const tables = {
    tw_defects: [
      def({ id: "flat", defect_key: "motive:900:11", first_reported: "2026-11-06" }),
      def({ id: "nopic", defect_key: "motive:900:12", first_reported: "2026-11-05" }),
      def({ id: "lost", defect_key: "motive:999:1", unit_number: "HT-9", first_reported: "2026-11-01" }),
      def({ id: "lt", defect_key: "motive:901:1", unit_number: "LT-512", first_reported: "2026-12-01" }),
    ],
    tw_defect_dvirs: [
      { defect_id: "flat", log_id: 900, part_id: 11, reported_on: "2026-11-06", unit_number: "DT-1" },
      { defect_id: "nopic", log_id: 900, part_id: 12, reported_on: "2026-11-06", unit_number: "DT-1" },
    ],
    tw_vehicles: [{ number: "DT-1", motive_vehicle_id: 6872410, motive_haul: true },
                  { number: "HT-9", motive_vehicle_id: null, motive_haul: true },
                  { number: "LT-512", motive_vehicle_id: 9, motive_haul: false }],
  };
  const stored = new Map();
  const updates = [];
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = "select"; }
    select() { return this; } limit() { return this; }
    eq(c, v) { this.f.push((r) => r[c] === v); return this; }
    is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this; }
    update(p) { this.op = "update"; this.p = p; return this; }
    then(res) {
      const rows = (tables[this.t] || []).filter((r) => this.f.every((g) => g(r)));
      if (this.op === "update") { rows.forEach((r) => Object.assign(r, this.p)); updates.push({ t: this.t, p: this.p }); return res({ error: null }); }
      return res({ data: rows.map((r) => ({ ...r })), error: null });
    }
  }
  const db = {
    from: (t) => new Q(t),
    storage: { from: (b) => ({ upload: async (path, bytes, opts) => {
      if (stored.has(`${b}/${path}`)) return { error: { message: "The resource already exists", statusCode: "409" } };
      stored.set(`${b}/${path}`, { bytes, type: opts.contentType });
      return { error: null };
    } }) },
  };
  const calls = [];
  const motiveDays = [];
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    calls.push(u.host + u.pathname);
    if (u.host === "photos.example") {
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } });
    }
    const from = u.searchParams.get("start_date"), to = u.searchParams.get("end_date");
    const truck = u.searchParams.getAll("vehicle_ids");
    if (!truck.length) motiveDays.push(from);
    const hit = REPORT.date >= from && REPORT.date <= to && (!truck.length || truck.includes("6872410"));
    /* The pre-trip on the same log comes back first; the defects are on
       the post-trip. */
    const reps = hit ? [{ inspection_report: { ...JSON.parse(JSON.stringify(REPORT)), id: 1, time: "x",
      inspection_type: "pre_trip", odometer: 3600, inspected_parts: [{ id: 5, status: "good" }] } },
      { inspection_report: JSON.parse(JSON.stringify(REPORT)) }] : [];
    return new Response(JSON.stringify({ inspection_reports: reps }), { status: 200 });
  };
  return { tables, stored, updates, db, calls, motiveDays };
}
const row = (tables, id) => tables.tw_defects.find((d) => d.id === id);

console.log("\n── a run ──");
{
  const w = world();
  const out = await runPhotos({ motiveKey: "k", db: w.db }, { budgetMs: 60000 });
  const flat = row(w.tables, "flat");
  is(flat.photo_path, "DT-1/900-11.jpg", "the flat tire's photo is stored under its truck");
  truthy(w.stored.has("dvir-photos/DT-1/900-11.jpg"), "…in the dvir-photos bucket, as the photo itself");
  is(flat.driver, "Pat Testdriver", "the driver is filled in");
  is(flat.odometer, 3696, "…the odometer");
  is(flat.inspection_type, "post_trip", "…and post-trip — from the report the defect is on, not the pre-trip on the same log");
  truthy(!!flat.photo_checked_at, "…and it is marked checked");
  const nopic = row(w.tables, "nopic");
  truthy(!!nopic.photo_checked_at && !nopic.photo_path, "a defect with no photo is marked checked, with no photo");
  is(nopic.driver, "Pat Testdriver", "…but still gets its driver and miles");
  const lost = row(w.tables, "lost");
  truthy(!lost.photo_checked_at, "one whose DVIR cannot be found is NOT marked checked");
  is(lost.photo_attempts, 1, "…it counts a try");
  truthy(!row(w.tables, "lt").photo_checked_at && !w.calls.some((c) => c.includes("901")),
    "a truck outside the Haul Division is never looked up");
  is(out.photos, 1, "the run says one photo");
  is(out.noPhoto, 1, "…one with none");
  is(out.failed, 1, "…and one it could not read");
  is(w.motiveDays.length, 0, "it only ever asks for the one truck's DVIRs, never the whole company's day");

  const again = await runPhotos({ motiveKey: "k", db: w.db }, { budgetMs: 60000 });
  is(again.looked, 1, "run again, only the one it could not read is tried");
  await runPhotos({ motiveKey: "k", db: w.db }, { budgetMs: 60000 });
  const fourth = await runPhotos({ motiveKey: "k", db: w.db }, { budgetMs: 60000 });
  is(fourth.looked, 0, `after ${MAX_TRIES} tries it stops being tried`);
}

{
  const w = world();
  w.tables.tw_defect_dvirs[0].reported_on = "2026-11-07";
  row(w.tables, "flat").first_reported = "2026-11-07";
  await runPhotos({ motiveKey: "k", db: w.db }, { budgetMs: 60000 });
  is(row(w.tables, "flat").photo_path, "DT-1/900-11.jpg", "a DVIR Motive files a day off from ours is still found");
}

{
  const w = world();
  w.stored.set("dvir-photos/DT-1/900-11.jpg", { bytes: new Uint8Array([1]) });
  await runPhotos({ motiveKey: "k", db: w.db }, { budgetMs: 60000 });
  is(row(w.tables, "flat").photo_path, "DT-1/900-11.jpg",
    "a photo already stored by a run that died halfway is taken as the photo");
}

{
  const w = world();
  const out = await runPhotos({ motiveKey: "k", db: w.db }, { budgetMs: -1 });
  is(out.looked, 0, "out of time, it stops — a scheduled run cannot overrun");
}

report(state, true);
