/* Vendors and sending them an order, in a real browser.
   ─────────────────────────────────────────────────────────────────
   scripts/test-poconfirm.mjs holds the send-and-confirm flow on the
   function side. This drives the Inventory screens:

   The vendor form takes the salesman and his cell, and refuses an
   order address that is not an email address.

   SEND TO VENDOR records the order and asks po-send to email it — and
   when po-send says there is no mailbox yet, records that it went out
   through the person's own mail program.

   Orders sent shows Confirmed (by whom, what they said), Waiting, or
   Not emailed, with Resend.

   Vite's preview does not run Netlify functions, so po-send is answered
   here and what the app asked it for is checked.

   Run the built app first:
     VITE_SUPABASE_URL=https://example.supabase.co \
     VITE_SUPABASE_ANON_KEY=placeholder npm run build
     npx vite preview --port 4173 &
     node scripts/test-vendorboard.mjs
*/
import { chromium } from "playwright-core";
import { fakeRest, CHROME } from "./_fakerest.mjs";

const URL_ = process.env.APP_URL || "http://localhost:4173/";
let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const WHO = "parts.test@theallen.com";
const part = { id: "p1", part_number: "K37-1021", name: "Filter Assembly - Oil", category: "Filters",
  shop: "Clays Ferry Shop", uom: "each", on_hand: 1, allocated: 0, on_order: 0, available: 1,
  min_qty: 2, max_qty: 6, bin: "A1", unit_cost: 50.83, tags: "", active: true, tracked: true,
  stock_state: "low", suggested_order: 5, created_at: "2026-01-01", updated_at: "2026-01-01" };

const rows = {
  tw_parts_reorder: [part], tw_parts: [part],
  tw_vendors: [
    { id: "v1", name: "Rush Truck Center", email: "orders@rush.example", cc: null, phone: "859-555-0000",
      account: "ACC-77", note: null, active: true, rep_name: "Mike Testrep", rep_cell: "859-555-0101",
      created_at: "2026-01-01" },
  ],
  tw_part_vendor: [{ part_id: "p1", vendor_id: "v1", vendor_name: "Rush Truck Center",
    vendor_email: "orders@rush.example", overridden: false }],
  tw_vendor_categories: [{ category: "Filters", vendor_id: "v1", updated_at: "2026-01-01" }],
  tw_purchase_orders: [
    { id: "po-old", po_number: "PO-26-0003", vendor_id: "v1", vendor_name: "Rush Truck Center",
      vendor_email: "orders@rush.example", sent_how: "email", state: "ordered", total: 101.66, note: null,
      ordered_by: WHO, ordered_at: "2026-12-01T14:00:00Z", emailed_at: "2026-12-01T14:00:05Z",
      emailed_to: "orders@rush.example", confirm_token_hash: "x", confirmed_at: "2026-12-01T15:10:00Z",
      confirmed_name: "Mike Testrep", confirmed_note: "Ships Tuesday" },
    { id: "po-wait", po_number: "PO-26-0004", vendor_id: "v1", vendor_name: "Rush Truck Center",
      vendor_email: "orders@rush.example", sent_how: "email", state: "ordered", total: 50.83, note: null,
      ordered_by: WHO, ordered_at: "2026-12-02T14:00:00Z", emailed_at: "2026-12-02T14:00:05Z",
      emailed_to: "orders@rush.example", confirm_token_hash: "y", confirmed_at: null,
      confirmed_name: null, confirmed_note: null },
  ],
  tw_po_lines: [], tw_part_requests: [], tw_part_txns: [], tw_vehicles: [], tw_mechanics: [],
  tw_time_entries: [], tw_hours: [], tw_work_log: [], tw_settings: [],
};

try {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) {
  console.log(`SKIPPED — nothing serving ${URL_} (${e.message}).`);
  process.exit(3);
}

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1300 } });
await ctx.addInitScript(new Function(`localStorage.setItem("tirewear:who", ${JSON.stringify(WHO)});`));
const { writes } = await fakeRest(ctx, { rows, rpc: {
  tw_next_po_number: () => "PO-26-0007",
  tw_commit_order: () => ({ ok: true, id: "po-new", po_number: "PO-26-0007", total: 254.15 }),
} });

/* po-send. The first answer: sent. Switched to "no mailbox" for the
   resend, to drive the fallback. */
const sendCalls = [];
let mailbox = true;
await ctx.route("**/.netlify/functions/po-send", async (route) => {
  const b = JSON.parse(route.request().postData() || "{}");
  sendCalls.push(b);
  if (b.emailed) return route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' });
  const out = mailbox
    ? { ok: true, sent: true, to: ["orders@rush.example"], cc: [] }
    : { ok: true, sent: false, reason: "not configured", to: ["orders@rush.example"], cc: [],
        subject: "Purchase order PO-26-0004", text: "…\nConfirm you received this order:\nhttps://x/confirm", link: "https://x/confirm" };
  return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(out) });
});

const page = await ctx.newPage();
const crashes = [];
page.on("pageerror", (e) => crashes.push(String(e)));
const btn = (name) => page.getByRole("button", { name, exact: true });
const body = async () => (await page.locator("body").innerText()).replace(/[ \t]+/g, " ");

await page.goto(URL_, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
const inv = btn("Inventory").first();
if (!(await inv.isVisible().catch(() => false))) {
  await page.getByRole("button", { name: /^More/ }).first().click().catch(() => {});
  await page.waitForTimeout(300);
}
await btn("Inventory").first().click();
await page.waitForTimeout(1200);

console.log("── the vendor ──");
await btn("Vendors").first().click();
await page.waitForTimeout(1200);
let t = await body();
ok("the list shows the salesman", /Mike Testrep/.test(t));
ok("…and his cell, as a number to tap", (await page.locator('a[href="tel:8595550101"]').count()) === 1);
await btn("+ ADD VENDOR").click();
await page.waitForTimeout(300);
for (const l of ["Name", "Salesman", "Salesman's cell", "Email — orders go to", "Copy to", "Office phone", "Our account number"])
  ok(`the form asks for ${l}`, (await page.getByLabel(l, { exact: true }).count()) === 1);
await page.getByLabel("Name", { exact: true }).fill("Fleet Pride");
await page.getByLabel("Salesman", { exact: true }).fill("Dana Testrep");
await page.getByLabel("Salesman's cell", { exact: true }).fill("606-555-0199");
await page.getByLabel("Email — orders go to", { exact: true }).fill("orders at fleetpride");
await page.waitForTimeout(200);
t = await body();
ok("an address that is not an email is caught", /does not look like an email address/.test(t));
ok("…and will not save", await btn("SAVE").isDisabled());
await page.getByLabel("Email — orders go to", { exact: true }).fill("orders@fleetpride.example");
await btn("SAVE").click();
await page.waitForTimeout(1000);
const vpost = writes.filter((w) => w.table === "tw_vendors" && w.method === "POST").flatMap((w) => [].concat(w.body)).at(-1);
ok("it saves the salesman and his cell", vpost?.rep_name === "Dana Testrep" && vpost?.rep_cell === "606-555-0199",
  JSON.stringify(vpost));
ok("…and the order address", vpost?.email === "orders@fleetpride.example");

console.log("\n── orders sent ──");
await btn("Order parts").first().click();
await page.waitForTimeout(1500);
const rowOf = (po) => page.locator("tr").filter({ hasText: po });
t = (await rowOf("PO-26-0003").innerText()).replace(/\s+/g, " ");
ok("a confirmed order says so, by whom", /Confirmed/.test(t) && /Mike Testrep/.test(t), t);
ok("…with what they said", /Ships Tuesday/.test(t));
t = (await rowOf("PO-26-0004").innerText()).replace(/\s+/g, " ");
ok("one emailed and not confirmed says Waiting", /Waiting/.test(t) && /emailed/.test(t), t);
ok("…with Resend", (await rowOf("PO-26-0004").getByRole("button", { name: "Resend" }).count()) === 1);
ok("a confirmed one has no Resend", (await rowOf("PO-26-0003").getByRole("button", { name: "Resend" }).count()) === 0);

console.log("\n── sending a new one ──");
await btn("FILL FROM REORDER ALERTS").click();
await page.waitForTimeout(500);
await btn("REVIEW AND SEND").click();
await page.waitForTimeout(800);
t = await body();
ok("the dialog explains the confirm link", /emails it to orders@rush\.example with a Confirm we received this order link/.test(t));
ok("phoning it in is still there", (await btn("RECORD ONLY — PHONED IN").count()) === 1);
await btn("SEND TO VENDOR").click();
await page.waitForTimeout(1500);
const commit = writes.filter((w) => w.rpc === "tw_commit_order").at(-1);
ok("the order is recorded first, as emailed", commit?.body?.p_sent_how === "email", JSON.stringify(commit?.body));
ok("then po-send is asked to email that order", sendCalls.at(-1)?.poId === "po-new", JSON.stringify(sendCalls));
t = await body();
ok("it says it went, and to whom", /PO-26-0007 emailed to orders@rush\.example/.test(t),
  (t.match(/[^\n]*PO-26-0007[^\n]*/) || [""])[0]);

console.log("\n── no mailbox yet ──");
mailbox = false;
await rowOf("PO-26-0004").getByRole("button", { name: "Resend" }).click();
await page.waitForTimeout(1500);
ok("the resend goes through po-send", sendCalls.filter((c) => c.poId === "po-wait" && !c.emailed).length === 1);
ok("…and, with no mailbox, records that the person's own mail program sent it",
  sendCalls.some((c) => c.poId === "po-wait" && c.emailed), JSON.stringify(sendCalls));
t = await body();
ok("it says to press Send in their mail program", /opened in your mail program with the confirm link/.test(t));

ok("nothing threw", crashes.length === 0, crashes.join(" | "));
await browser.close();
console.log(bad ? `\n${bad} failed` : "\nall good");
process.exit(bad ? 1 : 0);
