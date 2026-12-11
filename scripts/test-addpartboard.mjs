/* Parts → Add a part, in a real browser.
   ─────────────────────────────────────────────────────────────────
   scripts/test-newpart.mjs holds the rules. This holds what only the
   page shows: the button is there, a part already in that shop is
   refused before anything is written, a good part is saved with its
   shelf count as its first movement (never written onto the part), and
   the list then shows it.

   Run the built app first:
     VITE_SUPABASE_URL=https://example.supabase.co \
     VITE_SUPABASE_ANON_KEY=placeholder npm run build
     npx vite preview --port 4173 &
     node scripts/test-addpartboard.mjs
*/
import { chromium } from "playwright-core";
import { fakeRest, CHROME } from "./_fakerest.mjs";
import { openPage } from "./_nav.mjs";

const URL_ = process.env.APP_URL || "http://localhost:4173/";
let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const part = (id, num, shop, name, onHand) => ({
  id, part_number: num, name, shop, category: "Filters", uom: "each",
  on_hand: onHand, allocated: 0, on_order: 0, available: onHand, min_qty: 2, max_qty: 10,
  bin: "A1", unit_cost: 12, tags: "", tracked: true, active: true,
  created_at: "2026-01-01", updated_at: "2026-01-01", vendor_id: null,
  stock_state: onHand <= 0 ? "out" : onHand <= 2 ? "low" : "ok", suggested_order: 0 });

const rows = {
  tw_parts: [], tw_part_txns: [], tw_vendors: [
    { id: "v1", name: "Truck Parts Co", email: null, cc: null, phone: null, account: null,
      note: null, rep_name: null, rep_cell: null, active: true }],
  tw_parts_reorder: [
    part("p1", "LF-3000", "Clays Ferry Shop", "Oil filter", 8),
    part("p2", "FF-5", "Nicholasville Shop", "Fuel filter", 1),
  ],
  tw_vehicles: [], tw_part_requests: [], tw_work_orders: [], tw_defects: [], tw_pm_due: [],
  tw_tires: [], tw_tire_wear: [], tw_settings: [], tw_on_clock: [], tw_work_log: [],
};

/* Stand in for the view and the trigger: a new tw_parts row shows in
   the reorder view, and an adjust moves its on_hand. */
const after = (table) => {
  if (table === "tw_parts") {
    for (const p of rows.tw_parts) {
      if (!rows.tw_parts_reorder.some((r) => r.id === p.id))
        rows.tw_parts_reorder.push({ ...part(p.id, p.part_number, p.shop, p.name, 0), ...p,
          on_hand: 0, available: 0, stock_state: "out" });
    }
  }
  if (table === "tw_part_txns") {
    for (const t of rows.tw_part_txns) {
      const r = rows.tw_parts_reorder.find((x) => x.id === t.part_id);
      if (r && !t.applied) { r.on_hand += t.qty_delta; r.available = r.on_hand; r.stock_state = "ok"; t.applied = true; }
    }
  }
};

try {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) {
  console.log(`SKIPPED — nothing serving ${URL_} (${e.message}).`);
  process.exit(3);
}

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
await ctx.addInitScript(() => localStorage.setItem("tirewear:who", "tester@theallen.com"));
const { writes } = await fakeRest(ctx, { rows, after });
const page = await ctx.newPage();
const crashes = [], rest400 = [];
page.on("pageerror", (e) => crashes.push(String(e)));
page.on("response", (r) => { if (r.url().includes("/rest/v1/") && r.status() === 400) rest400.push(r.url()); });

await page.goto(URL_, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
await openPage(page, "Inventory", "All parts", { wait: 1200 });

console.log("── the button ──");
const add = page.getByRole("button", { name: "Add a part", exact: true });
ok("All parts has an Add a part button", await add.isVisible());
await add.click();
await page.waitForTimeout(500);
const dlg = page.getByRole("dialog");
ok("it opens a form", (await dlg.count()) > 0 && /Add a part/.test(await dlg.innerText()));

console.log("\n── a part already there ──");
await dlg.getByLabel("Part number").fill("lf-3000");
await dlg.getByLabel("Shop").selectOption("Clays Ferry Shop");
await page.waitForTimeout(200);
let t = await dlg.innerText();
ok("it says so as soon as it is typed", /LF-3000 is already in Clays Ferry Shop — Oil filter/.test(t), t);
await dlg.getByRole("button", { name: "Save part" }).click();
await page.waitForTimeout(400);
ok("…and saving writes nothing", writes.length === 0, JSON.stringify(writes));

console.log("\n── the same number at another shop ──");
await dlg.getByLabel("Shop").selectOption("Nicholasville Shop");
await page.waitForTimeout(200);
t = await dlg.innerText();
ok("is allowed, with a warning where else it is", /also stocked at Clays Ferry Shop/.test(t) && !/already in/.test(t), t);

console.log("\n── a new part ──");
await dlg.getByLabel("Part number").fill("af-77 ");
await dlg.getByLabel("Description").fill("Air filter");
await dlg.getByLabel("Bin").fill("C3");
await dlg.getByLabel("On the shelf now").fill("6");
await dlg.getByLabel("Reorder at").fill("2");
await dlg.getByLabel("Order up to").fill("8");
await dlg.getByLabel("Unit cost").fill("24.50");
ok("vendors are offered when there are some", (await dlg.getByLabel("Vendor").count()) === 1);
await dlg.getByLabel("Vendor").selectOption("v1");
await dlg.getByRole("button", { name: "Save part" }).click();
await page.waitForTimeout(1500);

const ins = writes.filter((w) => w.method === "POST" && w.table === "tw_parts");
const body = ins[0]?.body || {};
ok("one part is written", ins.length === 1, JSON.stringify(writes));
ok("…upper-cased and trimmed, at the shop picked",
  body.part_number === "AF-77" && body.shop === "Nicholasville Shop", JSON.stringify(body));
ok("…with its details", body.name === "Air filter" && body.bin === "C3" && body.min_qty === 2
  && body.max_qty === 8 && body.unit_cost === 24.5 && body.vendor_id === "v1", JSON.stringify(body));
ok("…and NOT its count — on_hand is never written onto a part", !("on_hand" in body));
const txn = writes.filter((w) => w.method === "POST" && w.table === "tw_part_txns");
ok("the shelf count goes in as its first movement",
  txn.length === 1 && txn[0].body.qty_delta === 6 && txn[0].body.kind === "adjust", JSON.stringify(txn));
ok("…on the part just made", txn[0]?.body.part_id && txn[0].body.part_id === rows.tw_parts[0]?.id,
  `${txn[0]?.body.part_id} vs ${rows.tw_parts[0]?.id}`);
ok("…saying where it came from", /Opening count/.test(txn[0]?.body.note || ""));
ok("…and who added it", txn[0]?.body.who === "tester@theallen.com");

ok("the form closes", (await page.getByRole("dialog").count()) === 0);
t = await page.locator("main").innerText();
ok("the list shows the new part", /AF-77/.test(t) && /Air filter/.test(t), t.slice(0, 500));

console.log("\n── a part with nothing on the shelf ──");
await page.getByRole("button", { name: "Add a part", exact: true }).click();
await page.waitForTimeout(400);
await page.getByRole("dialog").getByLabel("Part number").fill("BELT-1");
await page.getByRole("dialog").getByLabel("Shop").selectOption("Clays Ferry Shop");
await page.getByRole("dialog").getByRole("button", { name: "Save part" }).click();
await page.waitForTimeout(1200);
ok("is saved with no movement at all",
  writes.filter((w) => w.table === "tw_parts").length === 2 && writes.filter((w) => w.table === "tw_part_txns").length === 1);

ok("no rejected reads", rest400.length === 0, rest400.join("\n    "));
console.log("\npage errors:", crashes.length ? crashes : "none");
bad += crashes.length;
await browser.close();
console.log(bad ? `\n${bad} check(s) FAILED` : "\nall checks passed");
process.exit(bad ? 1 : 0);
