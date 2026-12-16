/* Reads a photographed day sheet: a mechanic's handwritten list of the
   trucks they worked on, the hours and what they did.

   POST { mechanicId, image, mediaType }   image is base64, shrunk on the phone

   Returns what Grok (xAI) read. It writes nothing: the app shows the
   lines to the mechanic, matched against the fleet, and they fix and
   confirm them before any hours are booked.

   The key is XAI_API_KEY in Netlify's environment, never in the
   browser. It only reads for a real mechanic on the roster, and Netlify
   limits how often one address can call it. */
import { createClient } from "@supabase/supabase-js";
import { readSheet } from "./lib/sheet.mjs";
import { ReaderError } from "./lib/slip.mjs";

/* One retry on a dropped connection or a 5xx, inside Netlify's 60
   seconds: a person is standing there with a phone. */
function poster(key) {
  return async (url, body) => {
    let last;
    for (let i = 0; i < 2; i++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(i === 0 ? 40_000 : 15_000),
        });
        let json = null;
        try { json = await res.json(); } catch { /* an error page */ }
        if (res.status >= 500 && i === 0) { last = new ReaderError(res.status, "server error"); continue; }
        return { status: res.status, json };
      } catch (e) {
        last = e;
        if (e?.name === "TimeoutError") throw new ReaderError(504, "timeout");
      }
    }
    throw last;
  };
}

export default async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  let body = {};
  try { body = await req.json(); } catch { /* handled as a missing photo below */ }

  const xaiKey = process.env.XAI_API_KEY;
  if (!xaiKey) {
    return Response.json({ ok: false,
      error: "Reading day sheets is not switched on yet: XAI_API_KEY is not set in Netlify." },
      { status: 503 });
  }

  try {
    const mechanicId = String(body.mechanicId || "").trim();
    if (!/^[0-9a-f-]{36}$/i.test(mechanicId)) {
      return Response.json({ ok: false, error: "Whose timecard? Unlock your timecard first." }, { status: 400 });
    }
    let codes = [];
    const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
    if (url && key) {
      const db = createClient(url, key);
      const { data: m, error } = await db.from("tw_mechanics").select("id").eq("id", mechanicId).maybeSingle();
      if (error) throw error;
      if (!m) return Response.json({ ok: false, error: "That mechanic is not on the roster." }, { status: 404 });
      const { data: cc, error: ce } = await db.from("tw_cost_codes")
        .select("code,name,code_group,active").eq("active", true).order("sort_order");
      if (ce) throw ce;
      codes = (cc || []).map((c) => ({ code: c.code, name: c.name, group: c.code_group }));
    }

    const r = await readSheet(poster(xaiKey), body, { codes, model: process.env.SHEET_MODEL || undefined });
    console.log(JSON.stringify({ sheetRead: { ok: r.ok, lines: r.sheet?.lines.length,
      model: r.model, in: r.usage?.input_tokens, out: r.usage?.output_tokens, error: r.error } }));
    return Response.json(r, { status: r.ok ? 200 : r.status || 400 });
  } catch (e) {
    console.error("sheet-read failed:", e?.status || "", e?.message || e);
    const s = e?.status;
    const error = s === 429 ? "The reader is busy. Wait a minute and try again."
      : s === 504 ? "Reading took too long. Try again with the sheet flat and well lit."
      : s === 401 || s === 403 ? "The reader's key was refused. Check XAI_API_KEY in Netlify."
      : "The sheet could not be read just now. Try again, or add the hours by hand.";
    return Response.json({ ok: false, error }, { status: s === 429 ? 429 : 502 });
  }
};

export const config = {
  rateLimit: { windowLimit: 12, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
