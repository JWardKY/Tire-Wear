/* The photo a driver takes of a bad part on a DVIR, kept here.

   Motive hands the photo back as `picture_url` on the inspected part: a
   signed link that stops working fifteen minutes after Motive made it.
   Storing the link would store a dead link, so the photo itself is
   copied into our own storage the moment the link is fetched. Asking
   Motive again always gives a fresh link, which is what lets older
   defects be backfilled.

   The same read fills in what the defect import leaves out: who drove
   it, the odometer, and whether it was a pre-trip or a post-trip.

   It runs on its own schedule, a few defects at a time inside a time
   budget, so it can never make the midnight sync late. A defect is
   marked checked once its DVIR has been read, photo or not, so the
   backfill moves on; a Motive error leaves it unchecked to try again. */
import { findReport, isHaulUnit, haulUnits } from "./motive.mjs";

export const BUCKET = "dvir-photos";
export const MAX_BYTES = 10 * 1024 * 1024;
/* A defect whose DVIR cannot be read three runs running stops being
   tried, so one bad id cannot sit at the front of the queue for ever. */
export const MAX_TRIES = 3;
const TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/* Which defects to look at this run: Motive's, not yet checked, newest
   first — a fault reported this morning matters more than one from
   August — each with the DVIRs to try, its own first. */
export function photoPlan(defects = [], links = [], { limit = 40, haul = null } = {}) {
  const byDefect = new Map();
  for (const l of links) {
    if (!byDefect.has(l.defect_id)) byDefect.set(l.defect_id, []);
    byDefect.get(l.defect_id).push(l);
  }
  return defects
    .filter((d) => d.source === "motive" && isHaulUnit(d.unit_number, haul)
                   && !d.photo_checked_at && (d.photo_attempts || 0) < MAX_TRIES
                   && /^motive:\d+:\d+$/.test(d.defect_key || ""))
    .sort((a, b) => String(b.first_reported || "").localeCompare(String(a.first_reported || ""))
                    || String(a.defect_key).localeCompare(String(b.defect_key)))
    .slice(0, limit)
    .map((d) => {
      const [, logId, partId] = d.defect_key.split(":");
      const own = { log_id: Number(logId), part_id: Number(partId),
                    reported_on: d.first_reported, unit_number: d.unit_number };
      const rest = (byDefect.get(d.id) || [])
        .filter((l) => !(Number(l.log_id) === own.log_id && Number(l.part_id) === own.part_id))
        .sort((a, b) => String(b.reported_on).localeCompare(String(a.reported_on)));
      const mine = (byDefect.get(d.id) || [])
        .find((l) => Number(l.log_id) === own.log_id && Number(l.part_id) === own.part_id);
      return { defect: d, tries: [{ ...own, reported_on: mine?.reported_on || own.reported_on }, ...rest].slice(0, 3) };
    });
}

/* What one DVIR says about one of its parts, and about the inspection. */
export function fromReport(report, partId) {
  if (!report) return null;
  const part = (report.inspected_parts || []).find((p) => String(p.id) === String(partId));
  const dr = report.driver || null;
  const driver = dr ? [dr.first_name, dr.last_name].filter(Boolean).join(" ").trim() || null : null;
  const odo = Number(report.odometer);
  return {
    onReport: !!part,
    pictureUrl: (part && part.picture_url) || null,
    driver,
    odometer: Number.isFinite(odo) && odo > 0 ? Math.round(odo) : null,
    inspectionType: report.inspection_type || null,
  };
}

const safe = (s) => String(s || "").replace(/[^A-Za-z0-9-]+/g, "_").slice(0, 40) || "unit";
export const photoPath = (unit, logId, partId, ext = "jpg") => `${safe(unit)}/${logId}-${partId}.${ext}`;

/* The columns a check writes. Only fills a driver nobody has typed:
   a hand-corrected name is not overwritten by the import. */
export function defectPatch(defect, info, path, now) {
  const patch = { photo_checked_at: now };
  if (path) patch.photo_path = path;
  if (info) {
    if (info.driver && !defect.driver) patch.driver = info.driver;
    if (info.odometer != null) patch.odometer = info.odometer;
    if (info.inspectionType) patch.inspection_type = info.inspectionType;
  }
  return patch;
}

/* Downloads the photo. Refuses anything that is not a picture or is too
   big, so a changed link can never fill the bucket with something else. */
async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`photo download ${res.status}`);
  const type = String(res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const ext = TYPES[type] || (/\.jpe?g(\?|$)/i.test(url) && (type === "" || type === "binary/octet-stream" || type === "application/octet-stream") ? "jpg" : null);
  if (!ext) return { skip: `not a photo (${type || "no type"})` };
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_BYTES) return { skip: `photo too big (${bytes.length} bytes)` };
  return { bytes, ext, type: TYPES[type] ? type : "image/jpeg" };
}

async function store(db, path, file) {
  const { error } = await db.storage.from(BUCKET)
    .upload(path, file.bytes, { contentType: file.type, upsert: false });
  /* Already there from a run that died before marking the defect: the
     same DVIR part makes the same path, so it is the same photo. */
  if (error && !/exist|duplicate|409/i.test(`${error.message} ${error.statusCode || ""}`)) throw error;
}

export async function runPhotos({ motiveKey, db }, { budgetMs = 20000, limit = 40, start = Date.now() } = {}) {
  const [{ data: defects, error: e1 }, { data: links, error: e2 }, { data: vehicles, error: e3 }] = await Promise.all([
    db.from("tw_defects").select("id,defect_key,unit_number,source,first_reported,driver,photo_checked_at,photo_attempts")
      .eq("source", "motive").is("photo_checked_at", null).limit(2000),
    db.from("tw_defect_dvirs").select("defect_id,log_id,part_id,reported_on,unit_number").limit(5000),
    db.from("tw_vehicles").select("number,motive_vehicle_id,motive_haul"),
  ]);
  if (e1 || e2 || e3) throw (e1 || e2 || e3);
  const motiveIds = new Map((vehicles || []).filter((v) => v.motive_vehicle_id)
    .map((v) => [v.number, Number(v.motive_vehicle_id)]));

  const plan = photoPlan(defects || [], links || [], { limit, haul: haulUnits(vehicles || []) });
  const out = { waiting: (defects || []).length, looked: 0, photos: 0, noPhoto: 0, failed: 0, errors: [] };

  for (const { defect, tries } of plan) {
    if (Date.now() - start > budgetMs) break;
    out.looked += 1;
    try {
      let info = null, path = null, gotReport = false;
      for (const t of tries) {
        const report = await findReport(motiveKey, {
          motiveVehicleId: motiveIds.get(t.unit_number || defect.unit_number) || null,
          date: String(t.reported_on || "").slice(0, 10), logId: t.log_id,
          /* The report that holds this part: a pre-trip and a post-trip
             share a log, and only one has the defect on it. */
          partId: t.part_id,
        }, { wide: false });
        const here = fromReport(report, t.part_id);
        if (!here) continue;
        gotReport = true;
        if (!info) info = here;
        if (!here.pictureUrl) continue;
        const file = await download(here.pictureUrl);
        if (file.skip) { out.errors.push(`${defect.unit_number}: ${file.skip}`); continue; }
        const p = photoPath(defect.unit_number, t.log_id, t.part_id, file.ext);
        await store(db, p, file);
        path = p;
        break;
      }
      /* Not one of its DVIRs could be found: leave it for the next run
         rather than marking it as having no photo. */
      if (!gotReport) throw new Error("DVIR not found");
      const { error } = await db.from("tw_defects")
        .update(defectPatch(defect, info, path, new Date().toISOString())).eq("id", defect.id);
      if (error) throw error;
      if (path) out.photos += 1; else out.noPhoto += 1;
    } catch (e) {
      out.failed += 1;
      out.errors.push(`${defect.unit_number}: ${String(e?.message || e).slice(0, 200)}`);
      await db.from("tw_defects").update({ photo_attempts: (defect.photo_attempts || 0) + 1 })
        .eq("id", defect.id);
    }
  }
  out.errors = out.errors.slice(0, 10);
  return out;
}
