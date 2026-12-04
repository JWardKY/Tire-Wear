/* A purchase order a vendor confirms — the flow.
   ─────────────────────────────────────────────────────────────────
   netlify/functions/lib/poFlow.mjs with an in-memory store and a fake
   mailer: what gets emailed and to whom, the fallback when there is no
   mailbox yet, and the confirm page — which must NOT confirm on a plain
   GET, because Microsoft's link scanners open every link in a message.

     node scripts/test-poconfirm.mjs
*/
import { sendPo, markEmailed, confirmPo, RESEND_GAP_MS } from "../netlify/functions/lib/poFlow.mjs";
import { hashToken, tokenMatches, esc, recipientsOf, orderEmail, cleanConfirm }
  from "../netlify/functions/lib/po.mjs";

let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const NOW = Date.parse("2026-12-04T15:00:00Z");
function world({ configured = true } = {}) {
  const po = { id: "po1", po_number: "PO-26-0007", vendor_id: "v1", vendor_name: "Rush Truck Center",
    vendor_email: "orders@rush.example", state: "ordered", total: 235.68, note: null,
    ordered_by: "parts@theallen.com", emailed_at: null, confirm_token_hash: null, confirmed_at: null };
  const lines = [{ part_number: "K37-1021", name: "Filter Assembly - Oil", qty: 2 },
                 { part_number: "P637453", name: "Pre-Cleaner <Air Intake>", qty: 1 }];
  const vendor = { id: "v1", name: "Rush Truck Center", email: "orders@rush.example",
    cc: "mike@rush.example; orders@rush.example", rep_name: "Mike", account: "ACC-77" };
  const sent = [];
  const store = {
    getPo: async (id) => (id === po.id ? { ...po } : null),
    getLines: async () => lines,
    getVendor: async () => vendor,
    updatePo: async (id, patch) => { Object.assign(po, patch); },
  };
  const mail = { configured: () => configured, sendMail: async (m) => { sent.push(m); } };
  return { po, store, mail, sent, vendor };
}
const linkToken = (html) => new URL((html.match(/href="([^"]+po-confirm[^"]+)"/) || [])[1].replace(/&amp;/g, "&")).searchParams.get("t");

console.log("── sending ──");
let w = world();
let r = await sendPo(w.store, w.mail, { poId: "po1", origin: "https://allenhaul.netlify.app", now: NOW });
ok("it sends", r.ok && r.sent, JSON.stringify(r));
const m = w.sent[0];
ok("to the vendor's order address", JSON.stringify(m.to) === '["orders@rush.example"]');
ok("copying the copy-to list, without the order address twice", JSON.stringify(m.cc) === '["mike@rush.example"]', JSON.stringify(m.cc));
ok("replies go to whoever placed it", m.replyTo === "parts@theallen.com");
ok("the subject names the PO", /PO-26-0007/.test(m.subject));
ok("the email greets the salesman and carries our account", /Mike,/.test(m.html) && /ACC-77/.test(m.html));
ok("part text is escaped", /Pre-Cleaner &lt;Air Intake&gt;/.test(m.html) && !/<Air Intake>/.test(m.html));
const token = linkToken(m.html);
ok("it carries a confirm link", !!token && /\/\.netlify\/functions\/po-confirm\?po=po1&/.test(m.html.replace(/&amp;/g, "&")));
ok("only the token's hash is stored", w.po.confirm_token_hash === hashToken(token) && !JSON.stringify(w.po).includes(token));
ok("it is recorded as emailed", w.po.emailed_at === new Date(NOW).toISOString() && w.po.sent_how === "email");
ok("…to whom", w.po.emailed_to === "orders@rush.example, mike@rush.example");

r = await sendPo(w.store, w.mail, { poId: "po1", origin: "x", now: NOW + 10_000 });
ok("a second send inside a minute is refused", !r.ok && r.status === 429);
r = await sendPo(w.store, w.mail, { poId: "po1", origin: "https://a", now: NOW + RESEND_GAP_MS + 1 });
ok("a resend after that goes", r.ok && w.sent.length === 2);
const token2 = linkToken(w.sent[1].html);
ok("…with a new link", token2 && token2 !== token);
ok("…and the old link stops working", !tokenMatches(token, w.po.confirm_token_hash) && tokenMatches(token2, w.po.confirm_token_hash));

w = world(); w.vendor.email = ""; w.po.vendor_email = "";
r = await sendPo(w.store, w.mail, { poId: "po1", origin: "x", now: NOW });
ok("a vendor with no email is refused, saying so", !r.ok && /no email/.test(r.error));
r = await sendPo(w.store, w.mail, { poId: "nope", origin: "x", now: NOW });
ok("an order that does not exist is refused", !r.ok && r.status === 404);

console.log("\n── no mailbox set up yet ──");
w = world({ configured: false });
r = await sendPo(w.store, w.mail, { poId: "po1", origin: "https://allenhaul.netlify.app", now: NOW });
ok("it says it did not send", r.ok && r.sent === false && r.reason === "not configured", JSON.stringify(r));
ok("…and hands back the text with the confirm link in it", /Confirm you received this order:/.test(r.text) && r.text.includes(r.link));
ok("…the link works", tokenMatches(new URL(r.link).searchParams.get("t"), w.po.confirm_token_hash));
ok("nothing was mailed", w.sent.length === 0);
ok("it is not recorded as emailed until the person's mail program sends it", w.po.emailed_at === null);
await markEmailed(w.store, { poId: "po1", to: "orders@rush.example", now: NOW });
ok("…then it is", w.po.emailed_at === new Date(NOW).toISOString() && w.po.emailed_to === "orders@rush.example");

console.log("\n── the confirm page ──");
w = world();
await sendPo(w.store, w.mail, { poId: "po1", origin: "https://a", now: NOW });
const t = linkToken(w.sent[0].html);
let p = await confirmPo(w.store, { method: "GET", po: "po1", t });
ok("opening the link shows the order", p.status === 200 && /PO-26-0007/.test(p.html) && /K37-1021/.test(p.html));
ok("…with a Confirm button that posts", /<form method="post"/.test(p.html) && /Confirm we received this order/.test(p.html));
ok("opening it does NOT confirm it — a mail scanner opens every link", w.po.confirmed_at === null);
p = await confirmPo(w.store, { method: "GET", po: "po1", t: "wrong" });
ok("a wrong token is refused", p.status === 404 && /does not match/.test(p.html));
p = await confirmPo(w.store, { method: "POST", po: "po1", t: "wrong", form: { name: "x" } });
ok("…and cannot confirm", p.status === 404 && w.po.confirmed_at === null);
p = await confirmPo(w.store, { method: "POST", po: "po1", t, form: { name: "  Mike  Jones ", note: "K37 back-ordered, ships Tue" }, now: NOW + 3600_000 });
ok("pressing Confirm confirms it", w.po.confirmed_at === new Date(NOW + 3600_000).toISOString());
ok("…with who and what they said", w.po.confirmed_name === "Mike Jones" && w.po.confirmed_note === "K37 back-ordered, ships Tue");
ok("…and thanks them", /Thank you — confirmed/.test(p.html));
p = await confirmPo(w.store, { method: "POST", po: "po1", t, form: { name: "Someone else" }, now: NOW + 7200_000 });
ok("confirming twice keeps the first", /Already confirmed/.test(p.html) && w.po.confirmed_name === "Mike Jones");
r = await sendPo(w.store, w.mail, { poId: "po1", origin: "x", now: NOW + 9_000_000 });
ok("a confirmed order is not resent", !r.ok && r.status === 409);

console.log("\n── what comes in from the form ──");
ok("a name is trimmed and capped", cleanConfirm({ name: "x".repeat(200) }).name.length === 80);
ok("blank is nothing", cleanConfirm({ name: "  " }).name === null);
ok("html is escaped everywhere it is shown", esc(`<script>"'&`) === "&lt;script&gt;&quot;&#39;&amp;");
ok("recipients split on commas and semicolons",
  JSON.stringify(recipientsOf({ email: "a@x.com, b@x.com", cc: "c@x.com;a@x.com" })) === '{"to":["a@x.com","b@x.com"],"cc":["c@x.com"]}');
ok("no salesman, a plain greeting", /Hello,/.test(orderEmail({ po: { po_number: "P" }, lines: [], vendor: {} }).html));

console.log(bad ? `\n${bad} failed` : "\nall good");
process.exit(bad ? 1 : 0);
