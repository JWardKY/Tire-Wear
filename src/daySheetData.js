import { supabase } from "./supabase.js";
import { shrinkPhoto } from "./slipData.js";
import * as time from "./timeData.js";
import { toEntry } from "./sheetMatch.js";

/* ── Day sheets: the I/O ──────────────────────────────────────────
   Reading a photographed day sheet, saving the lines the mechanic
   checked, and keeping the photo with the day. The matching is in
   sheetMatch.js; the reading is the sheet-read Netlify function. */

export const BUCKET = "day-sheets";
export { shrinkPhoto };

export async function readSheet(mechanicId, photo) {
  let res;
  try {
    res = await fetch("/.netlify/functions/sheet-read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mechanicId, image: photo.base64, mediaType: photo.mediaType }),
    });
  } catch {
    throw new Error("No connection. The sheet will be here — try again when you have signal.");
  }
  let r = {};
  try { r = await res.json(); } catch { /* a gateway error page */ }
  if (res.status === 429 && !r.error) throw new Error("Too many sheets in a minute. Wait a moment and try again.");
  if (!r.ok) throw new Error(r.error || `The sheet could not be read (${res.status}).`);
  return r.sheet;
}

/* The photo first, so the record never points at nothing; then the
   lines; then the record tying them together. A line that fails stops
   the rest and says which, with the ones already saved left standing —
   they are on the day for the mechanic to see. */
export async function saveSheet({ mechanicId, date, who, lines, photo, read, vehicles = [] }) {
  const path = `${mechanicId}/${date}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error: upErr } = await supabase.storage.from(BUCKET)
    .upload(path, photo.blob, { contentType: "image/jpeg", upsert: false });
  if (upErr) throw new Error(`The photo did not upload — ${upErr.message}. Nothing was saved.`);

  const ids = [];
  const keep = lines.filter((l) => !l.dropped);
  for (let i = 0; i < keep.length; i++) {
    try {
      ids.push(await time.saveCard({ ...toEntry(keep[i], { date, who,
        num: vehicles.find((v) => v.id === keep[i].vehId)?.num || "" }), parts: [] }, mechanicId));
    } catch (e) {
      throw new Error(`${ids.length} of ${keep.length} lines saved; the next one did not — ${e.message || e}`);
    }
  }

  const { error } = await supabase.from("tw_day_sheets").insert({
    mechanic_id: mechanicId, work_date: date, photo_path: path,
    read_lines: read || [], entry_ids: ids, who: who || null,
  });
  if (error) throw new Error(`The hours saved, but the photo was not kept with the day — ${error.message}`);
  return ids;
}

/* The sheets for one person's day, with links that work for an hour. */
export async function sheetsForDay(mechanicId, date) {
  if (!mechanicId || !date) return [];
  const { data, error } = await supabase.from("tw_day_sheets")
    .select("id,photo_path,entry_ids,who,created_at")
    .eq("mechanic_id", mechanicId).eq("work_date", date)
    .order("created_at", { ascending: true });
  if (error) throw error;
  const rows = data || [];
  if (!rows.length) return [];
  const { data: links, error: le } = await supabase.storage.from(BUCKET)
    .createSignedUrls(rows.map((r) => r.photo_path), 3600);
  if (le) throw le;
  const by = new Map((links || []).filter((x) => x.signedUrl && !x.error).map((x) => [x.path, x.signedUrl]));
  return rows.map((r) => ({
    id: r.id, path: r.photo_path, url: by.get(r.photo_path) || "",
    lines: (r.entry_ids || []).length, who: r.who || "", at: r.created_at,
  }));
}
