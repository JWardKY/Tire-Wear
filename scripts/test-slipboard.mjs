/* Scanning a slip onto a work order, in a real browser at iPad size.
   ─────────────────────────────────────────────────────────────────
   scripts/test-slip.mjs holds the reading and matching rules. This
   drives the screen: SCAN A SLIP on an order's page, a photo chosen,
   the reading shown line by line against the catalog, a guess left for
   the person, a new part given a shop, and ADD sending exactly the
   ticked lines to tw_apply_slip with the photo stored first.

   The photo reader and photo storage are faked here; no key is needed.

   Run the built app first:
     VITE_SUPABASE_URL=https://example.supabase.co \
     VITE_SUPABASE_ANON_KEY=placeholder npm run build
     npx vite preview --port 4173 &
     node scripts/test-slipboard.mjs
*/
import { chromium, devices } from "playwright-core";
import { fakeRest, CHROME } from "./_fakerest.mjs";
import { jsPDF } from "jspdf";

const URL_ = process.env.APP_URL || "http://localhost:4173/";
let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const WHO = "pat.testmechanic@theallen.com";
const rows = {
  tw_vehicles: [{ id: "v1807", number: "DT-1807", make: "Mack", model: "Granite", model_year: "2022",
    division: "DT", axle_config: "dump12", motive_vehicle_id: null, motive_asset_id: null,
    active: true, notes: null, created_at: "2026-01-01", updated_at: "2026-01-01" }],
  tw_mechanics: [{ id: "m1", name: "Sam Testmechanic", email: "sam@theallen.com", active: true, pin_set: true, role: "mechanic" }],
  tw_work_orders: [{ id: "w1", wo_number: "WO-26-0199", kind: "other", source_key: "manual:w1",
    vehicle_id: "v1807", unit_number: "DT-1807", title: "Oil leak", detail: null, priority: "normal",
    state: "done", assigned_to: null, assigned_name: null, assigned_at: null, started_at: null,
    completed_at: "2026-12-02T15:00:00Z", completed_by: "Sam Testmechanic", completion_note: "Gasket",
    created_by: "Sam", created_at: "2026-12-01T15:00:00Z", updated_at: "2026-12-01T15:00:00Z",
    hold_reason: null, hold_since: null },
    ...[["WO-26-0201", "open", null], ["WO-26-0202", "in progress", null],
        ["WO-26-0203", "open", "Waiting on a part"], ["WO-26-0204", "cancelled", null]]
      .map(([wo, state, hold], i) => ({ id: `w${i + 2}`, wo_number: wo, kind: "other",
        source_key: `manual:w${i + 2}`, vehicle_id: "v1807", unit_number: "DT-1807", title: `Job ${wo}`,
        detail: null, priority: "normal", state, assigned_to: null, assigned_name: null, assigned_at: null,
        started_at: state === "in progress" ? "2026-12-03T13:00:00Z" : null, completed_at: null,
        completed_by: null, completion_note: null, created_by: "Sam", created_at: "2026-12-03T12:00:00Z",
        updated_at: "2026-12-03T12:00:00Z", hold_reason: hold, hold_since: hold ? "2026-12-03T14:00:00Z" : null }))],
  tw_work_order_crew: [],
  tw_parts: [], tw_part_txns: [],
  tw_parts_reorder: [
    { id: "p1", part_number: "LF3000", name: "Lube filter", shop: "Main", category: null, uom: "each",
      on_hand: 4, allocated: 0, on_order: 0, available: 4, min_qty: 2, max_qty: 6, bin: null,
      unit_cost: 16.5, tags: null, tracked: true, active: true, stock_state: "ok", suggested_order: null },
    { id: "p2", part_number: "FF5052", name: "Fuel filter", shop: "Main", category: null, uom: "each",
      on_hand: 1, allocated: 0, on_order: 0, available: 1, min_qty: null, max_qty: null, bin: null,
      unit_cost: 22.5, tags: null, tracked: true, active: true, stock_state: "ok", suggested_order: null },
    { id: "p3", part_number: "X1", name: "Other", shop: "HT-1294", category: null, uom: "each",
      on_hand: 0, allocated: 0, on_order: 0, available: 0, min_qty: null, max_qty: null, bin: null,
      unit_cost: 1, tags: null, tracked: true, active: true, stock_state: "ok", suggested_order: null },
  ],
  tw_vendors: [{ id: "v1", name: "NAPA Auto Parts", email: null, cc: null, phone: null, account: null,
    note: null, rep_name: null, rep_cell: null, active: true, created_at: "2026-01-01" }],
  tw_slips: [],
  tw_time_entries: [], tw_hours: [], tw_work_log: [], tw_defects: [], tw_defects_open: [],
  tw_shifts: [], tw_shift_days: [], tw_on_clock: [], tw_timecard_days: [], tw_cost_codes: [],
  tw_pm_programs: [], tw_pm_due: [], tw_tire_alerts: [], tw_tires_due_out: [],
  tw_part_requests: [], tw_time_entry_parts: [], tw_timecard_approvals: [],
};

const READ = {
  readable: true, problem: null, docType: "invoice", vendorName: "NAPA AUTO PARTS", vendorPhone: null,
  docNumber: "4471-221", docDate: "2026-12-03", reference: null, subtotal: null, tax: 3.1, total: 88.17,
  doubts: [],
  lines: [
    { partNumber: "LF-3000", description: "Lube filter", qty: 2, unitCost: 18.99, lineTotal: 37.98, isCore: false, doubts: [] },
    { partNumber: "BAT 31", description: "Battery", qty: 1, unitCost: 25.99, lineTotal: 25.99, isCore: false, doubts: [] },
    { partNumber: "CORE", description: "Battery core", qty: 1, unitCost: 18, lineTotal: 18, isCore: true, doubts: [] },
    { partNumber: "FIL FF5052", description: "Fuel filter", qty: 1, unitCost: 22.5, lineTotal: 22.5, isCore: false, doubts: [] },
  ],
};

try {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) {
  console.log(`SKIPPED — nothing serving ${URL_} (${e.message}).`);
  process.exit(3);
}

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ ...devices["iPad (gen 7)"] });
await ctx.addInitScript(new Function(`localStorage.setItem("tirewear:who", ${JSON.stringify(WHO)});`));
const { writes } = await fakeRest(ctx, { rows, rpc: { tw_apply_slip: () => ({ ok: true, id: "s1", lines: 2 }) } });

/* ADD's first try is lost on the way (shop Wi-Fi); the second goes
   through. Both are kept, to check they are the same slip. */
const tries = [];
await ctx.route("**/rest/v1/rpc/tw_apply_slip", async (route) => {
  tries.push(JSON.parse(route.request().postData() || "{}").p);
  if (tries.length === 1) return route.abort("connectionreset");
  return route.fallback();
});

const reads = [];
await ctx.route("**/.netlify/functions/slip-read", async (route) => {
  reads.push(JSON.parse(route.request().postData() || "{}"));
  await route.fulfill({ status: 200, headers: { "content-type": "application/json" },
    body: JSON.stringify({ ok: true, slip: READ }) });
});
const uploads = [];
await ctx.route("**/storage/v1/object/**", async (route) => {
  uploads.push(route.request().url());
  await route.fulfill({ status: 200, headers: { "content-type": "application/json" },
    body: JSON.stringify({ Key: "slips/x.jpg", Id: "1" }) });
});

const page = await ctx.newPage();
const crashes = [];
page.on("pageerror", (e) => crashes.push(String(e)));
const body = async () => (await page.locator("body").innerText()).replace(/[ \t]+/g, " ");
const btn = (name) => page.getByRole("button", { name, exact: true });

await page.goto(URL_, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
await page.getByRole("button", { name: "Work orders", exact: true }).first().click();
await page.waitForTimeout(800);
console.log("── on every order that is not cancelled ──");
const row = (wo) => page.locator("tr").filter({ hasText: wo });
const filterBy = (v) => page.locator("select").filter({ hasText: "Everything" }).first().selectOption(v);
await filterBy("all");
await page.waitForTimeout(1000);
for (const [wo, what] of [["WO-26-0201", "open"], ["WO-26-0202", "in progress"],
                          ["WO-26-0203", "on hold"], ["WO-26-0199", "done"]]) {
  ok(`the board row has SCAN SLIP — ${what}`,
    (await row(wo).getByRole("button", { name: "SCAN SLIP", exact: true }).count()) === 1);
  await btn(wo).first().click();
  await page.waitForTimeout(800);
  ok(`…and so does its page`, (await btn("SCAN A SLIP").count()) === 1);
  await btn("← ALL WORK ORDERS").click();
  await page.waitForTimeout(600);
}
ok("a cancelled order has neither",
  (await row("WO-26-0204").getByRole("button", { name: "SCAN SLIP", exact: true }).count()) === 0);
await btn("WO-26-0204").first().click();
await page.waitForTimeout(800);
ok("…on its page either", (await btn("SCAN A SLIP").count()) === 0);
await btn("← ALL WORK ORDERS").click();
await page.waitForTimeout(600);
await row("WO-26-0202").getByRole("button", { name: "SCAN SLIP", exact: true }).click();
await page.waitForTimeout(400);
ok("SCAN SLIP on the board row opens the camera for that order",
  (await btn("TAKE A PHOTO").count()) === 1 && /WO-26-0202/.test(await body()));
await btn("CANCEL").click().catch(() => {});
await page.waitForTimeout(400);

/* A finished order: the invoice arrives after the job is closed. */
await page.locator("select").filter({ hasText: "Everything" }).first().selectOption("done");
await page.waitForTimeout(1000);
await btn("WO-26-0199").first().click();
await page.waitForTimeout(1000);

console.log("── on a finished order ──");
ok("SCAN A SLIP is on the page", (await btn("SCAN A SLIP").count()) === 1);
await btn("SCAN A SLIP").click();
await page.waitForTimeout(400);
ok("it opens on taking the photo", (await btn("TAKE A PHOTO").count()) === 1);
ok("the camera input asks for the back camera",
  (await page.locator('input[type=file][capture="environment"]').count()) === 1);

/* A real image, so the phone-side shrink has something to decode. */
const png = await page.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = 2400; c.height = 3200;
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 2400, 3200);
  g.fillStyle = "#000"; g.font = "120px sans-serif"; g.fillText("INVOICE", 200, 300);
  const b = await new Promise((r) => c.toBlob(r, "image/png"));
  return Array.from(new Uint8Array(await b.arrayBuffer()));
});
await page.locator('input[type=file][capture="environment"]')
  .setInputFiles({ name: "slip.png", mimeType: "image/png", buffer: Buffer.from(png) });
await page.waitForTimeout(2000);

console.log("\n── reading it ──");
ok("the photo went to the reader for this order", reads.length === 1 && reads[0].wo === "WO-26-0199");
ok("shrunk to a JPEG first", reads[0]?.mediaType === "image/jpeg" && reads[0].image.length < 1_000_000,
  `${reads[0]?.mediaType} ${reads[0]?.image?.length}`);
let t = await body();
ok("the review shows every line", ["LF-3000", "BAT 31", "CORE", "FIL FF5052"].every((s) => t.includes(s)));
ok("the vendor is picked", (await page.locator("select").first().inputValue()) === "v1");
ok("the matched filter says so", /IN CATALOG/.test(t));
ok("the guess says to check it", /CHECK THE NUMBER/.test(t) && /closest in the catalog is FF5052/.test(t));
ok("the core charge is marked", /CORE CHARGE/.test(t));
ok("a price that moved is offered as a catalog update", /Slip says \$18\.99, catalog says \$16\.50/.test(t));
ok("ADD counts the two ticked lines", (await btn("ADD 2 TO WO-26-0199").count()) === 1);

console.log("\n── nothing goes in without a person ──");
ok("no write yet", !writes.some((w) => w.rpc === "tw_apply_slip"));
await page.getByText("It is FF5052").click();
await page.waitForTimeout(200);
ok("accepting the guess ticks it", (await btn("ADD 3 TO WO-26-0199").count()) === 1);
await page.getByText(/update the catalog cost/).click();

console.log("\n── no sideways scroll on an iPad ──");
const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
ok("the dialog fits", wide <= 1, `${wide}px too wide`);

await btn("ADD 3 TO WO-26-0199").click();
await page.waitForTimeout(1500);

console.log("\n── the reply is lost; ADD again ──");
ok("the first try did not get through, and it says so",
  tries.length === 1 && !writes.some((w) => w.rpc === "tw_apply_slip")
  && (await btn("ADD 3 TO WO-26-0199").count()) === 1);
await btn("ADD 3 TO WO-26-0199").click();
await page.waitForTimeout(1500);
ok("the second try is the same slip, so the database books it once",
  tries.length === 2 && /^[0-9a-f-]{36}$/.test(tries[0]?.id || "") && tries[1]?.id === tries[0]?.id,
  JSON.stringify(tries.map((t) => t?.id)));
ok("…with the same photo, stored once", uploads.length === 1 && tries[1]?.photo_path === tries[0]?.photo_path);

console.log("\n── booking it ──");
const call = writes.find((w) => w.rpc === "tw_apply_slip");
const p = call?.body?.p;
ok("the photo was stored first", uploads.length === 1 && /\/slips\/WO-26-0199\//.test(uploads[0]), uploads[0]);
ok("one call books the slip", !!p);
ok("three lines, not the core", p?.lines?.length === 3, JSON.stringify(p?.lines));
ok("matched, new and accepted-guess parts as expected",
  p?.lines?.[0]?.part_id === "p1" && p?.lines?.[1]?.part_id === null && p?.lines?.[2]?.part_id === "p2");
ok("the new part goes in the shop of the rest", p?.lines?.[1]?.shop === "Main", p?.lines?.[1]?.shop);
ok("the catalog cost only updated where ticked",
  p?.lines?.[0]?.update_cost === true && p?.lines?.[2]?.update_cost === false);
ok("came in on the slip by default", p?.lines?.every((l) => l.source === "slip"));
ok("on this order and truck", p?.work_order === "WO-26-0199" && p?.vehicle_id === "v1807");
ok("with the vendor and invoice number", p?.vendor_id === "v1" && p?.doc_number === "4471-221");
ok("and the photo's path", /^WO-26-0199\//.test(p?.photo_path || ""), p?.photo_path);
ok("the dialog closed", (await btn("TAKE A PHOTO").count()) === 0 && !/Check the slip/.test(await body()));
console.log("\n── a PDF invoice dropped on the order ──");
/* A real two-page PDF, as a vendor would email it. */
const pdf = new jsPDF();
pdf.setFontSize(22); pdf.text("NAPA AUTO PARTS — INVOICE 4471-221", 15, 25);
pdf.setFontSize(14); pdf.text("LF-3000  Lube filter  2 @ 18.99", 15, 45);
pdf.addPage(); pdf.text("Page two: terms", 15, 25);
const pdfBytes = Array.from(new Uint8Array(pdf.output("arraybuffer")));
await page.evaluate((bytes) => {
  const dt = new DataTransfer();
  dt.items.add(new File([new Uint8Array(bytes)], "NAPA-4471-221.pdf", { type: "application/pdf" }));
  const target = [...document.querySelectorAll("button")].find((b) => b.textContent.includes("ALL WORK ORDERS"));
  for (const type of ["dragenter", "dragover", "drop"]) {
    target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
  }
}, pdfBytes);
await page.waitForTimeout(4000);
ok("dropping it on the order opens Scan a slip and reads it", reads.length === 2 && reads[1].wo === "WO-26-0199",
  `${reads.length} reads`);
ok("…drawn into a picture the reader can take", reads[1]?.mediaType === "image/jpeg" && reads[1]?.image?.length > 1000,
  `${reads[1]?.mediaType} ${reads[1]?.image?.length}`);
t = await body();
ok("the lines come up to check, as with a photo", /LF-3000/.test(t) && /Check the slip/.test(t));
ok("the file picker takes PDFs", /application\/pdf/.test(
  await page.locator('input[aria-label="Choose a file"]').first().getAttribute("accept").catch(() => "") || ""));
const add2 = page.getByRole("button", { name: /^ADD \d+ TO WO-26-0199$/ });
await add2.click();
await page.waitForTimeout(1500);
const p2 = writes.filter((w) => w.rpc === "tw_apply_slip").at(-1)?.body?.p;
ok("the PDF itself is what is stored", uploads.length === 2 && /\/slips\/WO-26-0199\/.+\.pdf$/.test(uploads[1]), uploads[1]);
ok("…and the slip points at the PDF", /^WO-26-0199\/.+\.pdf$/.test(p2?.photo_path || ""), p2?.photo_path);

ok("no crashes", crashes.length === 0, crashes.join(" | "));

await browser.close();
console.log(bad ? `\n${bad} failed` : "\nall good");
process.exit(bad ? 1 : 0);
