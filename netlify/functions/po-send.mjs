/* Emails a purchase order to its vendor, with a link to confirm it.

   The browser says which order and nothing else: who it goes to and what
   it says are read from the database here. The key the browser holds is
   public, so the most somebody with this URL can do is send a real order
   to the vendor it was raised for — once a minute at most.

   POST { poId }            send it (or, with no mailbox set up, hand
                            back the text and link for the person's own
                            mail program)
   POST { poId, emailed }   record that the person's own mail program
                            sent it */
import * as mail from "./lib/mail.mjs";
import { poStore } from "./lib/poStore.mjs";
import { sendPo, markEmailed } from "./lib/poFlow.mjs";

export default async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  let body = {};
  try { body = await req.json(); } catch { /* an empty body is a missing poId */ }
  try {
    const store = poStore();
    const origin = process.env.URL || new URL(req.url).origin;
    const r = body.emailed
      ? await markEmailed(store, { poId: body.poId, to: body.to })
      : await sendPo(store, mail, { poId: body.poId, origin });
    console.log(JSON.stringify({ poSend: { poId: body.poId, ok: r.ok, sent: r.sent, error: r.error } }));
    return Response.json(r, { status: r.ok ? 200 : r.status || 400 });
  } catch (e) {
    console.error("po-send failed:", e?.message || e);
    return Response.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
};
