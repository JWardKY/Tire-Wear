/* Reads a photographed invoice or packing slip for a work order.

   POST { wo, image, mediaType }   image is base64, already shrunk on the phone

   Returns what Grok (xAI) read, checked against its own arithmetic. It
   writes nothing: the app shows the lines to a person, who confirms
   them, and only then does tw_apply_slip book anything.

   The key is XAI_API_KEY in Netlify's environment, never in the
   browser. The page's Supabase key is public, so two things stop this
   URL being a free photo reader for anybody: it only reads for a real
   work order, and Netlify limits how often one address can call it. */
import { createClient } from "@supabase/supabase-js";
import { readSlip, ReaderError } from "./lib/slip.mjs";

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
      error: "Reading slips is not switched on yet: XAI_API_KEY is not set in Netlify." },
      { status: 503 });
  }

  try {
    const wo = String(body.wo || "").trim();
    const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
    if (!wo) return Response.json({ ok: false, error: "Which work order?" }, { status: 400 });
    if (url && key) {
      const { data, error } = await createClient(url, key).from("tw_work_orders")
        .select("id").eq("wo_number", wo).neq("state", "cancelled").maybeSingle();
      if (error) throw error;
      if (!data) return Response.json({ ok: false, error: `No work order ${wo}.` }, { status: 404 });
    }

    const r = await readSlip(poster(xaiKey), body, { model: process.env.SLIP_MODEL || undefined });
    console.log(JSON.stringify({ slipRead: { wo, ok: r.ok, lines: r.slip?.lines.length,
      model: r.model, in: r.usage?.input_tokens, out: r.usage?.output_tokens, error: r.error } }));
    return Response.json(r, { status: r.ok ? 200 : r.status || 400 });
  } catch (e) {
    console.error("slip-read failed:", e?.status || "", e?.message || e);
    const s = e?.status;
    const error = s === 429 ? "The reader is busy. Wait a minute and try again."
      : s === 504 ? "Reading took too long. Try again with the slip flat and well lit."
      : s === 401 || s === 403 ? "The slip reader's key was refused. Check XAI_API_KEY in Netlify."
      : "The slip could not be read just now. Try again, or enter the parts with PARTS.";
    return Response.json({ ok: false, error }, { status: s === 429 ? 429 : 502 });
  }
};

export const config = {
  rateLimit: { windowLimit: 12, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
