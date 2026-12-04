/* ── A read slip, against what we already know ────────────────────
   The photo reader says what is printed. This says what it means here:
   which catalog part each line is, which vendor sent it, and where the
   slip and the catalog disagree. Nothing here touches the database.

   Part numbers are matched with spaces, dashes and dots taken out and
   case ignored, because "LF-3000" on the slip and "LF3000" in the
   catalog are the same filter and a person would never think otherwise.
   Anything looser than that — the slip's number ending in ours, say — is
   offered as a guess, marked, and never ticked for them. */

export const normPn = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const words = (s) => String(s ?? "").toLowerCase()
  .replace(/&/g, " and ")
  .replace(/[^a-z0-9 ]+/g, " ")
  .split(/\s+/)
  .filter((w) => w && !["inc", "llc", "co", "corp", "company", "the", "of", "ltd"].includes(w));

/* The vendor on the slip, among ours. Exact on the significant words
   first; then one name containing the other ("NAPA" against "NAPA Auto
   Parts — Richmond"), which is how the shop's vendor list is written. */
export function matchVendor(name, vendors = []) {
  const want = words(name).join(" ");
  if (!want) return null;
  const live = vendors.filter((v) => v.active !== false);
  const exact = live.find((v) => words(v.name).join(" ") === want);
  if (exact) return exact;
  const hits = live.filter((v) => {
    const have = words(v.name).join(" ");
    if (!have) return false;
    const [short, long] = have.length < want.length ? [have, want] : [want, have];
    return short.length >= 4 && ` ${long} `.includes(` ${short} `);
  });
  return hits.length === 1 ? hits[0] : null;
}

/* The catalog part a line is, and how sure that is.
   'matched' — the same number. If it is stocked in more than one shop,
     the shop the slip is going to wins, then the one with stock.
   'likely'  — one number ends with the other (vendors put a line code in
     front: "FIL 1234" for our 1234). Shown, never assumed.
   'new'     — nothing like it in the catalog. */
export function matchPart(line, parts = [], shop = "") {
  const pn = normPn(line?.partNumber);
  if (!pn) return { status: "new", part: null };
  const live = parts.filter((p) => p.active !== false);
  const same = live.filter((p) => normPn(p.num) === pn);
  if (same.length) {
    const pick = same.find((p) => p.shop === shop)
      || [...same].sort((a, b) => (b.onHand || 0) - (a.onHand || 0))[0];
    return { status: "matched", part: pick };
  }
  if (pn.length >= 5) {
    const near = live.filter((p) => {
      const c = normPn(p.num);
      return c.length >= 5 && c !== pn && (c.endsWith(pn) || pn.endsWith(c));
    });
    if (near.length) {
      const pick = near.find((p) => p.shop === shop) || near[0];
      return { status: "likely", part: pick };
    }
  }
  return { status: "new", part: null };
}

/* The slip's price and ours disagree by more than rounding. */
export function costDiffers(slipCost, catalogCost) {
  if (slipCost == null || catalogCost == null) return false;
  const a = Number(slipCost);
  const b = Number(catalogCost);
  return Math.abs(a - b) > Math.max(0.01, Math.abs(b) * 0.005);
}

/* Every line of a read slip, ready for a person to check.
   A core charge is not a part that goes on the truck, so it starts
   unticked; so does a line whose number nobody could read, because
   ticking it would be guessing for them. */
export function planSlip(slip = {}, { parts = [], vendors = [], shop = "" } = {}) {
  const vendor = matchVendor(slip.vendorName, vendors);
  const lines = (slip.lines || []).map((l, i) => {
    const m = matchPart(l, parts, shop);
    const doubts = [...(l.doubts || [])];
    if (m.status === "likely") doubts.push(`Slip says ${l.partNumber}, closest in the catalog is ${m.part.num} — check it is the same part`);
    const priceChange = m.part && costDiffers(l.unitCost, m.part.cost);
    return {
      key: `l${i}`,
      partNumber: l.partNumber || "",
      description: l.description || "",
      qty: l.qty ?? null,
      unitCost: l.unitCost ?? null,
      lineTotal: l.lineTotal ?? null,
      isCore: !!l.isCore,
      match: m.status,
      part: m.part,
      catalogCost: m.part?.cost ?? null,
      priceChange,
      include: !l.isCore && !!l.partNumber && l.qty != null && m.status !== "likely",
      doubts,
    };
  });
  return {
    vendor,
    lines,
    doubts: [...(slip.doubts || [])],
  };
}

/* Why a line as the person has left it cannot be booked, or "". */
export function whyNot(line, shop) {
  if (!line.include) return "";
  if (!(Number(line.qty) > 0)) return "Put in how many";
  if (!line.part && !String(line.partNumber || "").trim()) return "Put in a part number";
  if (!line.part && !shop) return "Pick which shop new parts go in";
  return "";
}

/* What tw_apply_slip is sent: only the ticked lines, in the shape the
   database function reads. `id` is the slip's own id, made once when the
   scan opens: sent again on a retry, the database finds the slip already
   in and books nothing twice. */
export function toApply(plan, { id, wo, vehId, vendor, slip, shop, source, photoPath, who }) {
  const lines = plan.lines.filter((l) => l.include).map((l) => ({
    part_id: l.part?.id || null,
    part_number: l.part ? l.part.num : String(l.partNumber).trim(),
    name: l.part ? l.part.name : l.description,
    qty: Number(l.qty),
    unit_cost: l.unitCost == null || l.unitCost === "" ? null : Number(l.unitCost),
    update_cost: !!(l.part && l.updateCost),
    source,
    shop: l.part ? l.part.shop : shop,
  }));
  return {
    id: id || null,
    work_order: wo,
    vehicle_id: vehId || null,
    vendor_id: vendor?.id || null,
    vendor_name: vendor?.name || slip.vendorName || null,
    doc_type: slip.docType || null,
    doc_number: slip.docNumber || null,
    doc_date: slip.docDate || null,
    total: slip.total ?? null,
    photo_path: photoPath || null,
    shop,
    who,
    lines,
    read: slip,
  };
}
