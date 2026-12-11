/* ── Adding a part by hand ────────────────────────────────────────
   The import is for bringing a whole catalog in. This is for the one
   part that turned up on a truck and is not in it.

   What it checks, and why:
   - A part number and a shop. A part is a part number AT a shop — the
     same filter is stocked at Clays Ferry and Nicholasville as two rows
     — and the database refuses a second row for the same pair.
   - Not already there. Said here, by name, before the database says it
     in a code nobody can read. Case and spaces do not make a new part:
     "lf-3000" is LF-3000.
   - Stocked at another shop is not an error, but it is worth saying:
     it is usually the same part, typed into the wrong shop.
   - Counts and money are numbers, none of them negative, and "order up
     to" is not below "reorder at".

   Pure, so it is tested on its own (scripts/test-newpart.mjs). The
   opening count is not written onto the part: on_hand only ever moves
   by a transaction, so it goes in as the part's first movement. */

const norm = (s) => String(s ?? "").trim();
const key = (s) => norm(s).toUpperCase().replace(/\s+/g, "");

const num = (v) => {
  const s = norm(v);
  if (s === "") return { empty: true, value: null };
  const n = Number(s.replace(/[$,]/g, ""));
  return Number.isFinite(n) ? { value: n } : { bad: true };
};

export const BLANK = {
  num: "", name: "", shop: "", bin: "", category: "", uom: "each",
  onHand: "", min: "", max: "", cost: "", vendorId: "",
};

export function checkNewPart(f = {}, existing = []) {
  const errors = [];
  const partNum = norm(f.num).toUpperCase();
  const shop = norm(f.shop);

  if (!partNum) errors.push("A part number is needed.");
  if (!shop) errors.push("Pick the shop it is stocked at.");

  const same = partNum && shop
    ? existing.find((p) => key(p.num) === key(partNum) && key(p.shop) === key(shop))
    : null;
  if (same) errors.push(`${same.num} is already in ${same.shop}${same.name ? ` — ${same.name}` : ""}. Open it from the list instead.`);

  const elsewhere = partNum && !same
    ? [...new Set(existing.filter((p) => key(p.num) === key(partNum)).map((p) => p.shop))]
    : [];

  const n = {};
  for (const [k, label] of [["onHand", "On the shelf"], ["min", "Reorder at"],
    ["max", "Order up to"], ["cost", "Unit cost"]]) {
    const r = num(f[k]);
    if (r.bad) errors.push(`${label} has to be a number.`);
    else if (r.value != null && r.value < 0) errors.push(`${label} cannot be below zero.`);
    n[k] = r.value;
  }
  if (n.min != null && n.max != null && n.max < n.min)
    errors.push("Order up to cannot be less than reorder at.");

  return {
    ok: errors.length === 0,
    errors,
    warning: elsewhere.length
      ? `${partNum} is also stocked at ${elsewhere.join(", ")}. Adding it here makes a separate count for ${shop}.`
      : "",
    fields: {
      num: partNum, shop, name: norm(f.name), bin: norm(f.bin), category: norm(f.category),
      uom: norm(f.uom) || "each",
      onHand: n.onHand ?? 0, min: n.min, max: n.max, cost: n.cost,
      vendorId: norm(f.vendorId) || null,
    },
  };
}

/* What the database says when two people add the same part at once. */
export const isDuplicate = (e) => e?.code === "23505"
  || /duplicate key|part_number_shop/i.test(String(e?.message || ""));
