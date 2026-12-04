/* The page a vendor's "Confirm we received this order" link opens.
   GET shows the order and a Confirm button; only the POST confirms, so a
   mail scanner opening the link changes nothing. See lib/po.mjs. */
import { poStore } from "./lib/poStore.mjs";
import { confirmPo } from "./lib/poFlow.mjs";

const HTML = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex" };

export default async (req) => {
  const url = new URL(req.url);
  let form = {};
  let po = url.searchParams.get("po");
  let t = url.searchParams.get("t");
  if (req.method === "POST") {
    const f = new URLSearchParams(await req.text());
    form = { name: f.get("name"), note: f.get("note") };
    po = f.get("po") || po;
    t = f.get("t") || t;
  } else if (req.method !== "GET") {
    return new Response("GET or POST", { status: 405 });
  }
  try {
    const r = await confirmPo(poStore(), { method: req.method, po, t, form });
    if (req.method === "POST") console.log(JSON.stringify({ poConfirm: { po, status: r.status } }));
    return new Response(r.html, { status: r.status, headers: HTML });
  } catch (e) {
    console.error("po-confirm failed:", e?.message || e);
    return new Response("Something went wrong confirming this order. Please reply to the email instead.",
      { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
};
