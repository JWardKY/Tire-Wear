/* ── Sending an order and confirming it ───────────────────────────
   The two things the functions do, with the database and the mailer
   handed in, so a test can drive them with plain objects.

   store: { getPo(id), getLines(poId), getVendor(id), updatePo(id, patch) }
   mail:  { configured(), sendMail({ to, cc, replyTo, subject, html }) } */
import { newToken, hashToken, tokenMatches, confirmLink, orderEmail, recipientsOf,
  confirmPage, cleanConfirm } from "./po.mjs";

/* A resend inside this window is a double-tap, not a resend. Also what
   stops somebody with the function URL from flooding a vendor. */
export const RESEND_GAP_MS = 60 * 1000;

export async function sendPo(store, mail, { poId, origin, now = Date.now() }) {
  if (!poId) return { ok: false, status: 400, error: "Which order?" };
  const po = await store.getPo(poId);
  if (!po) return { ok: false, status: 404, error: "No such order." };
  if (po.confirmed_at) return { ok: false, status: 409, error: "The vendor has already confirmed this order." };
  if (po.state === "cancelled") return { ok: false, status: 409, error: "This order was cancelled." };
  if (po.emailed_at && now - Date.parse(po.emailed_at) < RESEND_GAP_MS)
    return { ok: false, status: 429, error: "It was emailed less than a minute ago." };

  const [lines, vendor] = await Promise.all([
    store.getLines(poId),
    po.vendor_id ? store.getVendor(po.vendor_id) : Promise.resolve(null),
  ]);
  const { to, cc } = recipientsOf(vendor || {}, po);
  if (!to.length) return { ok: false, status: 422, error: "This vendor has no email to send orders to." };

  /* A new link every send: an older email's link stops working, so the
     one in front of the vendor is always the current order. */
  const token = newToken();
  const link = confirmLink(origin, po.id, token);
  const email = orderEmail({ po, lines, vendor: vendor || {}, link });
  const replyTo = /@/.test(po.ordered_by || "") ? po.ordered_by : undefined;

  if (!mail.configured()) {
    /* No mailbox to send from yet. The link is still made and stored, so
       the app can open the order in the person's own mail program with
       the same confirm button in it, and the vendor can still confirm. */
    await store.updatePo(po.id, { confirm_token_hash: hashToken(token) });
    return { ok: true, sent: false, reason: "not configured", to, cc, subject: email.subject,
      text: email.text, link };
  }

  await mail.sendMail({ to, cc, replyTo, subject: email.subject, html: email.html });
  await store.updatePo(po.id, {
    confirm_token_hash: hashToken(token),
    emailed_at: new Date(now).toISOString(),
    emailed_to: [...to, ...cc].join(", "),
    sent_how: "email",
  });
  return { ok: true, sent: true, to, cc };
}

/* The app's fallback, after the person's own mail program has opened:
   record that it went out, the same way a sent one is recorded. */
export async function markEmailed(store, { poId, to, now = Date.now() }) {
  const po = await store.getPo(poId);
  if (!po) return { ok: false, status: 404, error: "No such order." };
  await store.updatePo(po.id, { emailed_at: new Date(now).toISOString(),
    emailed_to: String(to || po.vendor_email || ""), sent_how: "email" });
  return { ok: true };
}

/* GET shows the page; POST confirms. Returns { status, html }. */
export async function confirmPo(store, { method, po: poId, t, form = {}, now = Date.now() }) {
  const po = poId ? await store.getPo(poId) : null;
  if (!po || !tokenMatches(t, po.confirm_token_hash)) {
    return { status: 404, html: confirmPage({ state: "bad" }) };
  }
  const lines = await store.getLines(po.id);
  if (po.confirmed_at) return { status: 200, html: confirmPage({ state: "already", po, lines }) };
  if (method !== "POST") return { status: 200, html: confirmPage({ state: "ask", po, lines, token: t }) };

  const c = cleanConfirm(form);
  const patch = { confirmed_at: new Date(now).toISOString(), confirmed_name: c.name, confirmed_note: c.note };
  await store.updatePo(po.id, patch);
  return { status: 200, html: confirmPage({ state: "done", po: { ...po, ...patch }, lines }) };
}
