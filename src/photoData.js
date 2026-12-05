import { supabase } from "./supabase.js";
import { shrinkPhoto } from "./slipData.js";

/* ── Photos on a work order or a PM ────────────────────────────────
   A mechanic's picture of a part, a part number off a tag, the damage.
   Shrunk on the phone to 1600px (a few hundred KB, still sharp enough to
   read a tag), stored in the shop-photos bucket, and recorded in
   tw_photos against the work order, the PM service record, or both. */

export const BUCKET = "shop-photos";
export { shrinkPhoto };

const safe = (s) => String(s || "").replace(/[^A-Za-z0-9-]+/g, "_").slice(0, 40) || "x";

/* Where a photo goes: the order's folder, or the PM's truck folder. */
export function photoFolder({ workOrder, unit } = {}) {
  return workOrder ? `wo/${safe(workOrder)}` : `pm/${safe(unit)}`;
}

/* What gets written: one row for a work order, or one per PM service
   record when several services were done in one go — each service's
   history shows the photo, and they share the one stored picture. */
export function photoRows({ path, workOrder = null, pmIds = [], vehId = null, unit = "", caption = "", who = "" }) {
  const base = {
    photo_path: path,
    vehicle_id: vehId || null,
    unit_number: unit || null,
    caption: String(caption || "").trim().slice(0, 200) || null,
    who: who || null,
  };
  const pms = [...new Set((pmIds || []).filter(Boolean))];
  if (!workOrder && !pms.length) throw new Error("A photo goes on a work order or a PM.");
  if (!pms.length) return [{ ...base, work_order: workOrder, pm_completion_id: null }];
  return pms.map((id) => ({ ...base, work_order: workOrder || null, pm_completion_id: id }));
}

/* Stores the photo, then the rows. The photo goes first so a row never
   points at nothing; a stored photo with no row is just unused space. */
export async function addPhoto({ photo, workOrder = null, pmIds = [], vehId = null, unit = "", caption = "", who = "" }) {
  const rows0 = photoRows({ path: "x", workOrder, pmIds, vehId, unit, caption, who });
  const path = `${photoFolder({ workOrder, unit })}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error: upErr } = await supabase.storage.from(BUCKET)
    .upload(path, photo.blob, { contentType: "image/jpeg", upsert: false });
  if (upErr) throw upErr;
  const rows = rows0.map((r) => ({ ...r, photo_path: path }));
  const { error } = await supabase.from("tw_photos").insert(rows);
  if (error) throw error;
  return path;
}

const toPhoto = (r) => ({
  id: r.id, path: r.photo_path, caption: r.caption || "", who: r.who || "",
  at: r.created_at, workOrder: r.work_order || "", pmId: r.pm_completion_id || "",
  unit: r.unit_number || "",
});

/* With links that work for an hour, signed in one request. */
async function withLinks(rows) {
  const paths = [...new Set(rows.map((r) => r.path))];
  if (!paths.length) return rows;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(paths, 3600);
  if (error) throw error;
  const by = new Map((data || []).filter((x) => x.signedUrl && !x.error).map((x) => [x.path, x.signedUrl]));
  return rows.map((r) => ({ ...r, url: by.get(r.path) || "" }));
}

const COLS = "id,work_order,pm_completion_id,unit_number,caption,photo_path,who,created_at";

export async function photosForOrder(wo) {
  if (!wo) return [];
  const { data, error } = await supabase.from("tw_photos").select(COLS)
    .eq("work_order", wo).order("created_at", { ascending: true });
  if (error) throw error;
  return withLinks((data || []).map(toPhoto));
}

/* Photos per PM service record, for the history list: a map of record
   id → photos. One read for the whole page. */
export async function photosForPms(ids = []) {
  const want = [...new Set(ids.filter(Boolean))];
  const out = new Map();
  if (!want.length) return out;
  const rows = [];
  for (let i = 0; i < want.length; i += 100) {
    const { data, error } = await supabase.from("tw_photos").select(COLS)
      .in("pm_completion_id", want.slice(i, i + 100)).order("created_at", { ascending: true });
    if (error) throw error;
    rows.push(...(data || []));
  }
  for (const p of await withLinks(rows.map(toPhoto))) {
    if (!out.has(p.pmId)) out.set(p.pmId, []);
    out.get(p.pmId).push(p);
  }
  return out;
}

export async function deletePhoto(id) {
  const { error } = await supabase.from("tw_photos").delete().eq("id", id);
  if (error) throw error;
}
