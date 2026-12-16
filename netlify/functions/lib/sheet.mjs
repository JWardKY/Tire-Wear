/* Reading a mechanic's handwritten day sheet.

   The mechanic writes one line per truck: the truck number, the hours,
   what they did, the parts, a work order number. Grok (xAI) reads the
   photo and hands back what is written, in a fixed shape. Nothing here
   books an hour: the app shows every line to the mechanic, matched
   against the fleet, and they fix and confirm it before it is saved.

   So, as with slips, the job of this file is to be honest about what it
   could not read. A truck number with a smudged digit comes back with a
   "?" where the digit is, not with a confident guess — a guess that is a
   real truck is the one misread nobody catches.

   readSheet takes the HTTP call as an argument so the checks below run
   on fixtures without an API key (scripts/test-daysheet.mjs). */

import { MODEL, XAI_URL, checkImage, ReaderError } from "./slip.mjs";

export { MODEL, checkImage, ReaderError };

/* The chips on the equipment card, plus shop time. Kept in step with
   WORK_TYPES in src/timeData.js; the test checks they agree. */
export const WORK_TYPES = [
  "PM service", "Repair", "Tires", "DOT / annual",
  "Diagnostics", "Welding / fab", "Road call",
];
const KINDS = [...WORK_TYPES, "Shop time"];

const str = { anyOf: [{ type: "string" }, { type: "null" }] };
const num = { anyOf: [{ type: "number" }, { type: "null" }] };

export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["readable", "problem", "name", "date", "lines"],
  properties: {
    readable: { type: "boolean" },
    problem: str,
    name: str,
    date: str,
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["unit", "hours_written", "hours", "what", "parts", "work_order",
          "kind", "cost_code", "unclear"],
        properties: {
          unit: str,
          hours_written: str,
          hours: num,
          what: str,
          parts: str,
          work_order: str,
          kind: { type: "string", enum: KINDS },
          cost_code: str,
          unclear: str,
        },
      },
    },
  },
};

/* The cost codes go in the prompt so the guess is one of the shop's own
   codes, by name. It is only a guess: the mechanic sees it and can
   change it, and a line with none has to be given one before it saves. */
export function promptFor(codes = []) {
  const list = codes
    .filter((c) => c && c.code && c.group !== "Other")
    .map((c) => `${c.code} = ${c.name}${c.group ? ` (${c.group})` : ""}`)
    .join("\n");
  return `This is a photo of a handwritten day sheet from a mechanic in a heavy-truck shop (dump trucks, tractors, trailers). Each row is one piece of work: a truck or unit number, the hours spent, what was done, any parts used, and sometimes a work order number. "Shop" (or a place, like a parts run) instead of a truck number means shop time, not a truck.

Rules:
- One entry in lines per filled-in row, top to bottom. Skip empty rows and the printed headings.
- unit: the truck number exactly as written, keeping any letters and dash (DT-1804, HT 1134, 1804). If a character cannot be read, put ? in its place (DT-18?2). Never swap in a different number that looks plausible. For shop time, write SHOP.
- hours_written: the hours exactly as written (2.5, 2½, 1/2, 3 hrs). hours: the same as a decimal number (2.5, 0.5, 3). If the hours cannot be read, hours is null.
- what: what the mechanic did, in their words, spelling fixed only where it is obvious.
- parts: the parts written on that row, as written, or null.
- work_order: a work order number on that row, as written, or null.
- kind: the closest of the listed kinds. A PM, service or grease is "PM service". Tire work is "Tires". Shop cleanup, parts runs, meetings and waiting are "Shop time".
- cost_code: the one code from this list that best fits the work, or null if none fits. Shop time is null.
${list}
- unclear: a short reason when anything on that row is hard to read, crossed out or ambiguous; otherwise null.
- name and date: as written at the top of the sheet, date as YYYY-MM-DD if a year is written, else as written; null if missing.
- If the photo is not a day sheet or cannot be read, set readable false, say why in problem, and return no lines.`;
}

const text = (v) => {
  const s = String(v ?? "").trim();
  return s || null;
};

/* Hours as written, to a number. The model gives its own reading too;
   where both exist and disagree, the line is flagged rather than either
   one trusted. */
export function hoursOf(v) {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
  let s = String(v).toLowerCase().replace(/hours?|hrs?|h\b/g, "").replace(",", ".").trim();
  s = s.replace(/½/g, " 1/2").replace(/¼/g, " 1/4").replace(/¾/g, " 3/4").trim();
  let m = s.match(/^(\d+)\s+(\d)\/(\d)$/);
  if (m) return Math.round((Number(m[1]) + Number(m[2]) / Number(m[3])) * 100) / 100;
  m = s.match(/^(\d)\/(\d)$/);
  if (m && Number(m[2])) return Math.round((Number(m[1]) / Number(m[2])) * 100) / 100;
  if (/^\d+(\.\d+)?$/.test(s) || /^\.\d+$/.test(s)) {
    const n = Number(s);
    return n > 0 ? Math.round(n * 100) / 100 : null;
  }
  return null;
}

/* What came back, made safe to show. Matching the truck numbers against
   the fleet happens in the app (src/sheetMatch.js), which has the fleet. */
export function tidy(raw = {}, codes = []) {
  const known = new Set(codes.map((c) => String(c.code)));
  const lines = (Array.isArray(raw.lines) ? raw.lines : []).map((l) => {
    const doubts = [];
    if (text(l.unclear)) doubts.push(text(l.unclear));
    const written = text(l.hours_written);
    const fromText = hoursOf(written);
    const fromModel = hoursOf(l.hours);
    /* The writing first: it is what the mechanic put down. */
    let hours = fromText ?? fromModel;
    if (fromText != null && fromModel != null && Math.abs(fromText - fromModel) > 0.01) {
      doubts.push(`Hours written as "${written}"`);
    }
    if (hours != null && hours > 24) { doubts.push(`${hours} hours is more than a day`); hours = null; }
    if (hours == null) doubts.push("Couldn't read the hours");
    const unit = text(l.unit);
    const shop = !!unit && /^shop\b/i.test(unit);
    const kind = KINDS.includes(l.kind) ? l.kind : (shop ? "Shop time" : "Repair");
    const code = text(l.cost_code);
    return {
      unit: shop ? "SHOP" : unit,
      shop: shop || kind === "Shop time",
      hours,
      hoursWritten: written,
      what: text(l.what) || "",
      parts: text(l.parts) || "",
      workOrder: text(l.work_order) || "",
      kind,
      costCode: code && known.has(code) && kind !== "Shop time" ? code : "",
      doubts,
    };
  }).filter((l) => l.unit || l.hours != null || l.what);

  return {
    readable: raw.readable !== false,
    problem: text(raw.problem),
    name: text(raw.name),
    date: text(raw.date),
    lines,
  };
}

export async function readSheet(post, { image, mediaType }, { codes = [], model } = {}) {
  const bad = checkImage({ image, mediaType });
  if (bad) return { ok: false, status: 400, error: bad };

  const body = {
    model: model || MODEL,
    /* A timecard is somebody's pay; xAI keeps a request for 30 days
       unless told not to. */
    store: false,
    reasoning: { effort: "medium" },
    max_output_tokens: 12000,
    input: [{
      role: "user",
      content: [
        { type: "input_image", image_url: `data:${mediaType};base64,${image}`, detail: "high" },
        { type: "input_text", text: promptFor(codes) },
      ],
    }],
    text: { format: { type: "json_schema", name: "day_sheet", schema: SCHEMA, strict: true } },
  };

  const { status, json: res } = await post(XAI_URL, body);
  if (status < 200 || status >= 300) {
    throw new ReaderError(status, res?.error?.message || res?.error || res?.message || `HTTP ${status}`);
  }
  if (res?.status === "incomplete") {
    return { ok: false, status: 422, error: "The sheet could not be read in one go. Take the picture again, closer." };
  }
  const parts = (res?.output || []).filter((o) => o.type === "message").flatMap((o) => o.content || []);
  if (parts.some((c) => c.type === "refusal")) {
    return { ok: false, status: 422, error: "The photo could not be read. Add the hours by hand instead." };
  }
  const out = parts.filter((c) => c.type === "output_text").map((c) => c.text).join("");
  let raw;
  try { raw = JSON.parse(out); } catch {
    return { ok: false, status: 502, error: "The reading came back garbled. Try again." };
  }
  const sheet = tidy(raw, codes);
  if (!sheet.readable) {
    return { ok: false, status: 422,
      error: `That doesn't look like a day sheet${sheet.problem ? ` — ${sheet.problem}` : ""}. Take the picture again with the whole sheet in view.` };
  }
  if (!sheet.lines.length) {
    return { ok: false, status: 422, error: "No lines were read off the sheet. Take the picture again, flat and well lit." };
  }
  return { ok: true, sheet, model: res.model, usage: res.usage };
}
