/* Changing a work order from its own page, in a real browser.
   ─────────────────────────────────────────────────────────────────
   scripts/test-workorderedit.mjs holds the rules. This drives the page:

   An order in progress — edit its title, priority and truck (and only
   those columns are written), hold it and take it off hold, cancel it
   with a reason, and reopen it. The page stays on the order throughout,
   even as it leaves the list's filter.

   A finished order — the case the parts manager asked for: the invoice
   arrives after the job is closed. PARTS is still there, the parts are
   shown netted, and FIX takes a wrong part back off (onto the shelf) or
   changes how many.

   Run the built app first:
     VITE_SUPABASE_URL=https://example.supabase.co \
     VITE_SUPABASE_ANON_KEY=placeholder npm run build
     npx vite preview --port 4173 &
     node scripts/test-woeditboard.mjs
*/
import { chromium } from "playwright-core";
import { fakeRest, CHROME } from "./_fakerest.mjs";

const URL_ = process.env.APP_URL || "http://localhost:4173/";
let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const WHO = "pat.testmechanic@theallen.com";
const veh = (id, number) => ({ id, number, make: "Mack", model: "Granite", model_year: "2022",
  division: "DT", axle_config: "dump12", motive_vehicle_id: null, motive_asset_id: null,
  active: true, notes: null, created_at: "2026-01-01", updated_at: "2026-01-01" });
const wo = (o) => ({ kind: "other", source_key: `manual:${o.id}`, detail: null, priority: "normal",
  assigned_to: null, assigned_name: null, assigned_at: null, started_at: null, completed_at: null,
  completed_by: null, completion_note: null, created_by: "Sam Testmechanic",
  created_at: "2026-12-01T15:00:00Z", updated_at: "2026-12-01T15:00:00Z",
  hold_reason: null, hold_since: null, ...o });

const rows = {
  tw_vehicles: [veh("v1807", "DT-1807"), veh("v1808", "DT-1808")],
  tw_mechanics: [{ id: "m1", name: "Sam Testmechanic", email: "sam@theallen.com", active: true,
    pin_set: true, role: "mechanic" },
    { id: "m2", name: "Lee Testmechanic", email: "lee@theallen.com", active: true,
    pin_set: true, role: "mechanic" }],
  tw_work_orders: [
    wo({ id: "w1", wo_number: "WO-26-0199", vehicle_id: "v1807", unit_number: "DT-1807",
      title: "15k Mile Service", state: "in progress", assigned_to: "m1",
      assigned_name: "Sam Testmechanic", assigned_at: "2026-12-01T15:00:00Z" }),
    wo({ id: "w2", wo_number: "WO-26-0150", vehicle_id: "v1807", unit_number: "DT-1807",
      title: "Oil leak", state: "done", completed_at: "2026-11-20T15:00:00Z",
      completed_by: "Sam Testmechanic", completion_note: "Replaced pan gasket" }),
  ],
  tw_work_order_crew: [{ id: "c1", work_order: "w1", mechanic_id: "m1",
    mechanic_name: "Sam Testmechanic", added_by: WHO, added_at: "2026-12-01T15:00:00Z" }],
  tw_parts: [
    { id: "p1", part_number: "K37-1021", name: "Filter Assembly - Oil", unit_cost: 50.83, uom: "each", on_hand: 5, active: true },
    { id: "p2", part_number: "DBL7900", name: "Filter Assembly - Oil", unit_cost: 43.83, uom: "each", on_hand: 5, active: true },
  ],
  tw_parts_reorder: [],
  tw_part_txns: [
    { id: "x1", part_id: "p1", kind: "issue", qty_delta: -1, work_order: "WO-26-0150",
      note: null, who: WHO, created_at: "2026-11-20T14:00:00Z" },
    { id: "x2", part_id: "p2", kind: "issue", qty_delta: -1, work_order: "WO-26-0150",
      note: null, who: WHO, created_at: "2026-11-20T14:01:00Z" },
  ],
  tw_time_entries: [], tw_hours: [], tw_work_log: [], tw_defects: [], tw_defects_open: [],
  tw_shifts: [], tw_shift_days: [], tw_on_clock: [], tw_timecard_days: [], tw_cost_codes: [],
  tw_pm_programs: [], tw_pm_due: [], tw_tire_alerts: [], tw_tires_due_out: [],
  tw_part_requests: [], tw_time_entry_parts: [], tw_vendors: [], tw_timecard_approvals: [],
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
const { writes } = await fakeRest(ctx, { rows });
const page = await ctx.newPage();
const crashes = [];
page.on("pageerror", (e) => crashes.push(String(e)));
const body = async () => (await page.locator("body").innerText()).replace(/[ \t]+/g, " ");
const btn = (name) => page.getByRole("button", { name, exact: true });
const patches = () => writes.filter((w) => w.table === "tw_work_orders" && w.method === "PATCH");
const logged = (type) => writes.filter((w) => w.table === "tw_work_log" && w.method === "POST"
  && [].concat(w.body).some((b) => b.event_type === type)).flatMap((w) => [].concat(w.body));

await page.goto(URL_, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
await page.getByRole("button", { name: "Work orders", exact: true }).first().click();
await page.waitForTimeout(1500);
await btn("WO-26-0199").first().click();
await page.waitForTimeout(1200);

console.log("── an order in progress ──");
for (const b of ["EDIT", "PARTS", "HOLD", "CANCEL ORDER", "DONE", "PRINT"])
  ok(`${b} is on the page`, (await btn(b).count()) === 1);
ok("REOPEN is not — it is not closed", (await btn("REOPEN").count()) === 0);
ok("who is on it can be changed here", (await page.locator("select").filter({ hasText: "another pair of hands" }).count()) === 1);

console.log("\n── edit ──");
await btn("EDIT").click();
await page.waitForTimeout(400);
await page.getByLabel("What the job is").fill("15K service and grease");
await page.getByLabel("Priority").selectOption("now");
await page.getByLabel(/^Unit/).selectOption("v1808");
await page.waitForTimeout(200);
let t = await body();
ok("it says what will change", /Changing: Title 15k Mile Service → 15K service and grease; Priority Normal → Now; Unit DT-1807 → DT-1808/.test(t),
  (t.match(/Changing:[^\n]*/) || [""])[0]);
await btn("SAVE CHANGES").click();
await page.waitForTimeout(1200);
let p = patches().at(-1);
ok("only the changed columns are written",
  JSON.stringify(Object.keys(p?.body || {}).sort())
  === JSON.stringify(["priority", "title", "unit_number", "updated_at", "vehicle_id"]), JSON.stringify(p?.body));
ok("…to this order", /id=eq\.w1/.test(p?.filter || ""), p?.filter);
ok("the change is in the work log", logged("work_order_edited").length === 1
  && /WO-26-0199 — Title/.test(logged("work_order_edited")[0].summary), JSON.stringify(logged("work_order_edited")));
t = await body();
ok("the page shows the new title and truck", /15K service and grease/.test(t) && /DT-1808/.test(t));

console.log("\n── hold ──");
await btn("HOLD").click();
await page.waitForTimeout(300);
await btn("Waiting on parts").click();
await btn("PUT ON HOLD").click();
await page.waitForTimeout(1000);
ok("held with the reason", patches().at(-1)?.body?.hold_reason === "Waiting on parts");
ok("…logged", logged("work_order_held").length === 1);
ok("TAKE OFF HOLD replaces HOLD", (await btn("TAKE OFF HOLD").count()) === 1 && (await btn("HOLD").count()) === 0);
await btn("TAKE OFF HOLD").click();
await page.waitForTimeout(1000);
ok("taken off hold", patches().at(-1)?.body?.hold_reason === null);

console.log("\n── cancel and reopen ──");
await btn("CANCEL ORDER").click();
await page.waitForTimeout(300);
ok("a cancel will not go without a reason", await btn("CANCEL THE ORDER").isDisabled());
await page.getByLabel("Why it is not needed").fill("Done under WO-26-0201 instead");
await btn("CANCEL THE ORDER").click();
await page.waitForTimeout(1200);
p = patches().at(-1);
ok("cancelled — not done", p?.body?.state === "cancelled" && /Cancelled: Done under/.test(p.body.completion_note),
  JSON.stringify(p?.body));
t = await body();
ok("the page stays on the order though it left the filter", /WO-26-0199/.test(t) && (await btn("REOPEN").count()) === 1,
  t.slice(0, 300));
ok("…and says it was cancelled, and why", /Cancelled/.test(t) && /Done under WO-26-0201/.test(t));
ok("a cancelled order takes no parts", (await btn("PARTS").count()) === 0);
await btn("REOPEN").click();
await page.waitForTimeout(300);
await btn("REOPEN IT").click();
await page.waitForTimeout(1200);
p = patches().at(-1);
ok("reopened in progress — the crew is still on it", p?.body?.state === "in progress"
  && p.body.completed_at === null && p.body.completion_note === null, JSON.stringify(p?.body));
ok("…logged", logged("work_order_reopened").length === 1);
ok("DONE is back", (await btn("DONE").count()) === 1);

console.log("\n── a finished order, when the invoice comes in ──");
await page.getByRole("button", { name: /ALL WORK ORDERS/ }).click();
await page.waitForTimeout(800);
await page.locator("select").first().selectOption("done");
await page.waitForTimeout(1200);
await btn("WO-26-0150").first().click();
await page.waitForTimeout(1500);
ok("PARTS is still there on a done order", (await btn("PARTS").count()) === 1);
ok("…beside REOPEN", (await btn("REOPEN").count()) === 1 && (await btn("DONE").count()) === 0);
t = await body();
ok("both parts are on it", /K37-1021/.test(t) && /DBL7900/.test(t));

const fixOn = (num) => page.locator("tr").filter({ hasText: num }).getByRole("button", { name: "Fix" });
await fixOn("DBL7900").click();
await page.waitForTimeout(400);
await btn("TAKE IT OFF").click();
ok("a fix needs a reason", await btn("SAVE").isDisabled());
await page.getByLabel("Why", { exact: true }).fill("Invoice shows K37-1021 only");
t = await body();
ok("it says the part goes back on the shelf", /1 goes back on the shelf and comes off WO-26-0150/.test(t),
  (t.match(/[^\n]*back on the shelf[^\n]*/) || [""])[0]);
await btn("SAVE").click();
await page.waitForTimeout(1500);
const txns = () => writes.filter((w) => w.table === "tw_part_txns" && w.method === "POST").flatMap((w) => [].concat(w.body));
let x = txns().at(-1);
ok("the wrong part goes back on the shelf, against the order",
  x?.part_id === "p2" && x.kind === "adjust" && x.qty_delta === 1 && x.work_order === "WO-26-0150", JSON.stringify(x));
ok("…with the reason on it", /Corrected on WO-26-0150: Invoice shows K37-1021 only/.test(x?.note || ""));
t = await body();
ok("it is gone from the order", !/DBL7900/.test(t));
ok("…and the total is the one part", /Total parts\s*\$50\.83/.test(t), (t.match(/Total parts[^\n]*/) || [""])[0]);

await fixOn("K37-1021").click();
await page.waitForTimeout(400);
await page.getByLabel("How many should be on the order").fill("2");
await page.getByLabel("Why", { exact: true }).fill("Two on the invoice");
await btn("SAVE").click();
await page.waitForTimeout(1500);
x = txns().at(-1);
ok("up to 2 issues one more off the shelf", x?.part_id === "p1" && x.kind === "issue" && x.qty_delta === -1, JSON.stringify(x));
t = await body();
ok("…and the order shows 2", /2 × K37-1021/.test(t), (t.match(/[^\n]*K37-1021[^\n]*/) || [""])[0]);

ok("nothing threw", crashes.length === 0, crashes.join(" | "));
await browser.close();
console.log(bad ? `\n${bad} failed` : "\nall good");
process.exit(bad ? 1 : 0);
