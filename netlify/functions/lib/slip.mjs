/* Reading a photographed invoice or packing slip.

   Grok (xAI) reads the photo and hands back what is printed on it, in a
   fixed shape. Nothing here decides what goes on a work order: the app
   shows every line to a person, matched against the catalog, and they
   confirm it. So the job of this file is to be honest about what it
   could not read rather than to fill gaps — a null cost a person types
   in beats a plausible one nobody checks.

   readSlip takes the HTTP call as an argument so the checks below can be
   exercised on fixtures without an API key (scripts/test-slip.mjs). */

export const MODEL = "grok-4.7";
export const XAI_URL = "https://api.x.ai/v1/responses";

/* Photos are shrunk on the phone to about 1600px on the long side, which
   is a few hundred KB. Anything far past that is not a phone photo. */
export const MAX_IMAGE_BYTES = 4_000_000;
const TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/* Nullable as anyOf, which xAI's docs list as enforced; they say
   nothing either way about a type array like ["string", "null"]. */
const str = { anyOf: [{ type: "string" }, { type: "null" }] };
const num = { anyOf: [{ type: "number" }, { type: "null" }] };

export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["readable", "problem", "doc_type", "vendor_name", "vendor_phone", "doc_number",
    "doc_date", "reference", "lines", "subtotal", "tax", "total"],
  properties: {
    readable: { type: "boolean" },
    problem: str,
    doc_type: { type: "string", enum: ["invoice", "packing_slip", "receipt", "other"] },
    vendor_name: str,
    vendor_phone: str,
    doc_number: str,
    doc_date: str,
    reference: str,
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["part_number", "description", "qty", "unit_cost", "line_total",
          "is_core", "unclear"],
        properties: {
          part_number: str,
          description: { type: "string" },
          qty: num,
          unit_cost: num,
          line_total: num,
          is_core: { type: "boolean" },
          unclear: str,
        },
      },
    },
    subtotal: num,
    tax: num,
    total: num,
  },
};

export const PROMPT = `This is a photo of a parts invoice, packing slip or counter receipt, taken by a mechanic in a heavy-truck shop (dump trucks and tractors). Read what is printed on it.

Rules:
- Copy exactly what is printed. Never guess or fill in a value that is not legible on the paper; use null instead.
- vendor_name is the company that sold or shipped the parts (usually the letterhead), not the shop it was sold to.
- doc_number is the invoice, slip or ticket number. reference is any PO, job, unit or work order number written on it, printed or handwritten.
- doc_date as YYYY-MM-DD.
- One entry in lines per part line. part_number exactly as printed, including dashes. Leave out freight, tax, fees and totals lines.
- unit_cost is the price for one, before tax. line_total is the extended price. If only one is printed, give that one and null for the other. A packing slip usually has no prices: null.
- Core charges and core returns: their own line with is_core true.
- unclear: a short reason when any value on that line is hard to read, smudged, handwritten or ambiguous; otherwise null.
- If the photo is not a parts document or cannot be read, set readable false, say why in problem, and return no lines.`;

/* The money on a slip, to the cent. */
const cents = (v) => {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};
const qtyOf = (v) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};
const text = (v) => {
  const s = String(v ?? "").trim();
  return s || null;
};
const isoDate = (v) => {
  const s = text(v);
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return Number.isFinite(new Date(`${s}T12:00:00Z`).getTime()) ? s : null;
};

/* What came back, made safe to show and checked against itself. The
   arithmetic is the cheapest misread detector there is: a 7 read as a 1
   in a price usually stops qty × price equalling the extended total. */
export function tidy(raw = {}) {
  const lines = (Array.isArray(raw.lines) ? raw.lines : []).map((l) => {
    const qty = qtyOf(l.qty);
    let unitCost = cents(l.unit_cost);
    const lineTotal = cents(l.line_total);
    const doubts = [];
    if (text(l.unclear)) doubts.push(text(l.unclear));
    if (unitCost == null && lineTotal != null && qty) {
      unitCost = Math.round((lineTotal / qty) * 100) / 100;
    }
    if (unitCost != null && lineTotal != null && qty
        && Math.abs(unitCost * qty - lineTotal) > Math.max(0.02, Math.abs(lineTotal) * 0.005)) {
      doubts.push(`${qty} × $${unitCost.toFixed(2)} is not the $${lineTotal.toFixed(2)} printed`);
    }
    if (!qty) doubts.push("No quantity read");
    if (!text(l.part_number)) doubts.push("No part number read");
    return {
      partNumber: text(l.part_number),
      description: text(l.description) || "",
      qty,
      unitCost,
      lineTotal,
      isCore: !!l.is_core,
      doubts,
    };
  });

  const out = {
    readable: raw.readable !== false,
    problem: text(raw.problem),
    docType: ["invoice", "packing_slip", "receipt", "other"].includes(raw.doc_type)
      ? raw.doc_type : "other",
    vendorName: text(raw.vendor_name),
    vendorPhone: text(raw.vendor_phone),
    docNumber: text(raw.doc_number),
    docDate: isoDate(raw.doc_date),
    reference: text(raw.reference),
    lines,
    subtotal: cents(raw.subtotal),
    tax: cents(raw.tax),
    total: cents(raw.total),
    doubts: [],
  };

  const sum = lines.reduce((a, l) =>
    a + (l.lineTotal ?? (l.unitCost != null && l.qty ? l.unitCost * l.qty : 0)), 0);
  if (out.subtotal != null && lines.length
      && lines.every((l) => l.lineTotal != null || (l.unitCost != null && l.qty))
      && Math.abs(sum - out.subtotal) > 0.05) {
    out.doubts.push(`The lines add to $${sum.toFixed(2)}, the slip says $${out.subtotal.toFixed(2)} — a line may be missed or misread`);
  }
  if (out.readable && !lines.length) out.doubts.push("No part lines were read");
  return out;
}

/* Refuses before spending anything on a request that is not a photo. */
export function checkImage({ image, mediaType } = {}) {
  if (!image || typeof image !== "string") return "No photo was sent.";
  if (!TYPES.has(mediaType)) return "The photo has to be a JPEG, PNG or WebP.";
  if (!/^[A-Za-z0-9+/=]+$/.test(image.slice(0, 200))) return "The photo did not arrive intact.";
  if (image.length * 0.75 > MAX_IMAGE_BYTES) return "The photo is too large. Try again — the app shrinks it first.";
  return "";
}

/* An error from the reader, carrying the HTTP status so the handler
   can tell "busy" from "broken". */
export class ReaderError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/* The call to xAI's Responses API. `post(url, body)` returns
   { status, json }: the real one is fetch, the tests pass a fake. */
export async function readSlip(post, { image, mediaType }, opts = {}) {
  const bad = checkImage({ image, mediaType });
  if (bad) return { ok: false, status: 400, error: bad };

  const body = {
    model: opts.model || MODEL,
    /* Invoices are the company's business, and xAI keeps a request for
       30 days unless told not to. */
    store: false,
    /* High is the default and the slowest; a slip is reading, not
       reasoning, and Netlify gives the function 60 seconds. */
    reasoning: { effort: "medium" },
    max_output_tokens: 16000,
    input: [{
      role: "user",
      content: [
        { type: "input_image", image_url: `data:${mediaType};base64,${image}`, detail: "high" },
        { type: "input_text", text: PROMPT },
      ],
    }],
    text: { format: { type: "json_schema", name: "slip", schema: SCHEMA, strict: true } },
  };

  const { status, json: res } = await post(XAI_URL, body);
  if (status < 200 || status >= 300) {
    throw new ReaderError(status, res?.error?.message || res?.error || res?.message || `HTTP ${status}`);
  }

  if (res?.status === "incomplete") {
    const why = res.incomplete_details?.reason || "";
    return /token/.test(why)
      ? { ok: false, status: 422, error: "The slip was too long to read in one go. Photograph it in two halves." }
      : { ok: false, status: 422, error: "The photo could not be read. Enter the parts with PARTS instead." };
  }

  const parts = (res?.output || [])
    .filter((o) => o.type === "message")
    .flatMap((o) => o.content || []);
  if (parts.some((c) => c.type === "refusal")) {
    return { ok: false, status: 422, error: "The photo could not be read. Enter the parts with PARTS instead." };
  }
  const text = parts.filter((c) => c.type === "output_text").map((c) => c.text).join("");
  let raw;
  try { raw = JSON.parse(text); } catch {
    return { ok: false, status: 502, error: "The reading came back garbled. Try again." };
  }
  return { ok: true, slip: tidy(raw), model: res.model, usage: res.usage };
}
