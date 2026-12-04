/* ── A purchase order a vendor can confirm ────────────────────────
   The order goes out by email with a link. The link opens a page with
   the order on it and a Confirm button; pressing the button is what
   marks the order received by the vendor, and the app shows it.

   Opening the link does NOT confirm it. Microsoft's mail scanners open
   every link in an incoming message to check it — Safe Links does it
   within seconds of delivery — so an order confirmed by a GET would be
   confirmed by a robot before any person read it. The page is a form,
   and only the POST counts.

   The link carries a random token. Only its SHA-256 is stored, on the
   order: tw_purchase_orders is readable with the app's public key, and
   a stored token would be a working confirm link for anyone who looked.

   Nothing here touches the network or the database. */
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";

export const newToken = () => randomBytes(24).toString("base64url");

export const hashToken = (t) => createHash("sha256").update(String(t || "")).digest("hex");

/* Constant-time, so the comparison cannot be timed one character at a
   time. Unequal lengths are simply false. */
export function tokenMatches(token, storedHash) {
  if (!token || !storedHash) return false;
  const a = Buffer.from(hashToken(token), "hex");
  const b = Buffer.from(String(storedHash), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export const confirmLink = (origin, poId, token) =>
  `${String(origin || "").replace(/\/$/, "")}/.netlify/functions/po-confirm?po=${encodeURIComponent(poId)}&t=${encodeURIComponent(token)}`;

const money = (n) => (n == null || !Number.isFinite(Number(n)) ? "" : `$${Number(n).toFixed(2)}`);
const ORG = "The Allen Company · Haul Division";

/* Where to send it: the vendor's order address, and the copy-to list
   (commas or semicolons). Duplicates and blanks dropped. */
export function recipientsOf(vendor = {}, po = {}) {
  const split = (s) => String(s || "").split(/[;,]/).map((x) => x.trim()).filter(Boolean);
  const to = [...new Set(split(vendor.email || po.vendor_email))];
  const cc = [...new Set(split(vendor.cc))].filter((a) => !to.includes(a));
  return { to, cc };
}

/* The email. HTML for Outlook, and the same thing as plain text for the
   fallback where the app opens the person's own mail program. */
export function orderEmail({ po = {}, lines = [], vendor = {}, link = "" }) {
  const subject = `Purchase order ${po.po_number} — ${ORG}`;
  const rows = lines.map((l) =>
    `<tr><td style="padding:6px 10px;border-top:1px solid #dde3e0;text-align:right">${esc(l.qty)}</td>`
    + `<td style="padding:6px 10px;border-top:1px solid #dde3e0;font-family:Consolas,monospace">${esc(l.part_number)}</td>`
    + `<td style="padding:6px 10px;border-top:1px solid #dde3e0">${esc(l.name)}</td></tr>`).join("");
  const greet = vendor.rep_name ? `${esc(vendor.rep_name)},` : "Hello,";
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#14202a;max-width:640px">
<div style="background:#0e2c1e;color:#fff;padding:14px 18px;font-weight:700;font-size:16px">${esc(ORG)}</div>
<p>${greet}</p>
<p>Please supply the parts below on purchase order <b>${esc(po.po_number)}</b>${vendor.account ? ` (our account ${esc(vendor.account)})` : ""}.</p>
<table style="border-collapse:collapse;font-size:13px;margin:8px 0 4px">
<tr><th style="padding:6px 10px;text-align:right">Qty</th><th style="padding:6px 10px;text-align:left">Part number</th><th style="padding:6px 10px;text-align:left">Description</th></tr>
${rows}
</table>
${po.total ? `<p style="color:#555">Estimated total ${esc(money(po.total))} — please confirm price and availability.</p>` : ""}
${po.note ? `<p><b>Note:</b> ${esc(po.note)}</p>` : ""}
<p style="margin:22px 0"><a href="${esc(link)}" style="background:#1d5c3e;color:#fff;padding:12px 18px;text-decoration:none;font-weight:700;border-radius:4px">Confirm we received this order</a></p>
<p style="color:#555;font-size:12px">The button opens a page showing this order; press Confirm there and we will see it at our end. Questions: reply to this email${po.ordered_by ? ` or contact ${esc(po.ordered_by)}` : ""}.</p>
</div>`;
  const text = [
    `Purchase order ${po.po_number}`, ORG, "",
    ...lines.map((l) => `${String(l.qty).padStart(4)}  ${l.part_number}  ${l.name || ""}`.trimEnd()), "",
    po.total ? `Estimated total ${money(po.total)} — please confirm price and availability.` : "",
    "", "Confirm you received this order:", link,
  ].join("\n");
  return { subject, html, text };
}

/* The page the link opens. `state`: "ask" (show the order and the
   button), "done" (just confirmed), "already", or "bad" (wrong or old
   link). */
export function confirmPage({ state, po = {}, lines = [], token = "", error = "" }) {
  const head = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Purchase order ${esc(po.po_number || "")}</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;background:#eef1f0;color:#14202a;margin:0}
.bar{background:#0e2c1e;color:#fff;padding:14px 18px;font-weight:700}
.card{background:#fff;max-width:620px;margin:20px auto;padding:20px 22px;border-radius:8px;border:1px solid #d6dce2}
table{border-collapse:collapse;width:100%;font-size:14px}td,th{padding:6px 8px;border-top:1px solid #e3e8e6;text-align:left}
input{width:100%;box-sizing:border-box;padding:10px;font-size:15px;border:1px solid #c9d1cc;border-radius:4px;margin:4px 0 12px}
button{background:#1d5c3e;color:#fff;border:0;padding:13px 20px;font-size:15px;font-weight:700;border-radius:4px;cursor:pointer}
.ok{color:#1d5c3e;font-weight:700;font-size:18px}.muted{color:#5d6b73;font-size:13px}</style></head>
<body><div class="bar">${esc(ORG)}</div><div class="card">`;
  const foot = `</div></body></html>`;
  if (state === "bad") {
    return `${head}<p class="ok" style="color:#a33">This link does not match an order.</p>
<p class="muted">It may have been replaced by a newer email for the same order — use the link in the latest one. ${esc(error)}</p>${foot}`;
  }
  const list = `<table><tr><th>Qty</th><th>Part number</th><th>Description</th></tr>${lines.map((l) =>
    `<tr><td>${esc(l.qty)}</td><td style="font-family:Consolas,monospace">${esc(l.part_number)}</td><td>${esc(l.name)}</td></tr>`).join("")}</table>`;
  if (state === "done" || state === "already") {
    const when = po.confirmed_at ? new Date(po.confirmed_at).toLocaleString("en-US", { timeZone: "America/New_York" }) : "";
    return `${head}<p class="ok">${state === "done" ? "Thank you — confirmed." : "Already confirmed."}</p>
<p>Purchase order <b>${esc(po.po_number)}</b> was confirmed${po.confirmed_name ? ` by ${esc(po.confirmed_name)}` : ""}${when ? ` on ${esc(when)}` : ""}. We can see it at our end.</p>${list}${foot}`;
  }
  return `${head}<p>Purchase order <b>${esc(po.po_number)}</b> for <b>${esc(po.vendor_name)}</b></p>${list}
<form method="post" style="margin-top:18px">
<input type="hidden" name="po" value="${esc(po.id)}"><input type="hidden" name="t" value="${esc(token)}">
<label class="muted">Your name</label><input name="name" autocomplete="name" maxlength="80">
<label class="muted">Anything we should know — back-ordered parts, a ship date (optional)</label><input name="note" maxlength="300">
<button type="submit">Confirm we received this order</button></form>${foot}`;
}

/* What the confirm page saves: trimmed and bounded, because it comes
   from a form anybody with the link can fill in. */
export function cleanConfirm(form = {}) {
  const t = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  return { name: t(form.name, 80) || null, note: t(form.note, 300) || null };
}
