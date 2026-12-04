/* Reads a photographed invoice or packing slip for a work order.

   POST { wo, image, mediaType }   image is base64, already shrunk on the phone

   Returns what Claude read, checked against its own arithmetic. It
   writes nothing: the app shows the lines to a person, who confirms
   them, and only then does tw_apply_slip book anything.

   The key is ANTHROPIC_API_KEY in Netlify's environment, never in the
   browser. The page's Supabase key is public, so two things stop this
   URL being a free photo reader for anybody: it only reads for a real
   work order, and Netlify limits how often one address can call it. */
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";
import { readSlip } from "./lib/slip.mjs";

export default async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  let body = {};
  try { body = await req.json(); } catch { /* handled as a missing photo below */ }

  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json({ ok: false,
      error: "Reading slips is not switched on yet: ANTHROPIC_API_KEY is not set in Netlify." },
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

    /* Two tries is plenty for a person standing there with a phone. */
    const client = new Anthropic({ maxRetries: 1, timeout: 50_000 });
    const r = await readSlip(client, body, {
      model: process.env.SLIP_MODEL || undefined,
      /* A custom base URL means a proxy or gateway, which may not pass
         the fallback beta through. */
      fallbacks: !process.env.ANTHROPIC_BASE_URL,
    });
    console.log(JSON.stringify({ slipRead: { wo, ok: r.ok, lines: r.slip?.lines.length,
      model: r.model, in: r.usage?.input_tokens, out: r.usage?.output_tokens, error: r.error } }));
    return Response.json(r, { status: r.ok ? 200 : r.status || 400 });
  } catch (e) {
    console.error("slip-read failed:", e?.status || "", e?.message || e);
    const busy = e instanceof Anthropic.RateLimitError || e?.status === 529;
    return Response.json({ ok: false,
      error: busy ? "The reader is busy. Wait a minute and try again."
        : e instanceof Anthropic.APIConnectionTimeoutError ? "Reading took too long. Try again with the slip flat and well lit."
        : "The slip could not be read just now. Try again, or enter the parts with PARTS." },
    { status: busy ? 429 : 502 });
  }
};

export const config = {
  rateLimit: { windowLimit: 12, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
