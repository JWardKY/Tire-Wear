/* The PM board and the timecard's PM, in a real browser.
   ─────────────────────────────────────────────────────────────────
   scripts/test-pmfromcard.mjs holds the rules. This holds what only the
   screen can show:

   1. The Due page is the 15K service, then the grease: for each, what is
      due, what is coming up next, and the units with none on record
      (which can never come due). The DOT annual is not on it.
   2. The odometer is checked against Motive. 283,625 typed on a truck
      Motive reads at 383,425 — DT-873's real slip — stops the save, says
      why, and "Use 383,425" fixes it. Blank saves Motive's number.
   3. A mechanic who writes "Grease" on a truck's card gets the grease
      ticked for them, and saving the card records it on the PM board at
      Motive's reading, with nothing else to do.

   Run the built app first:
     VITE_SUPABASE_URL=https://example.supabase.co \
     VITE_SUPABASE_ANON_KEY=placeholder npm run build
     npx vite preview --port 4173 &
     node scripts/test-pmboard.mjs
*/
import { chromium } from "playwright-core";
import { fakeRest, CHROME } from "./_fakerest.mjs";
import { todayISO } from "../src/day.js";

const URL_ = process.env.APP_URL || "http://localhost:4173/";
let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const TODAY = todayISO();
const day = (n) => new Date(Date.parse(TODAY + "T12:00:00Z") - n * 86400000).toISOString().slice(0, 10);
const MECH = { id: "m1", name: "Pat Testmechanic", email: "pat.testmechanic@theallen.com" };
const veh = (id, number) => ({ id, number, make: "Mack", model: "Granite", model_year: "2022",
  division: "DT", axle_config: "dump12", motive_vehicle_id: null, motive_asset_id: null,
  active: true, notes: null, created_at: "2026-01-01", updated_at: "2026-01-01" });
const vehicles = [veh("v873", "DT-873"), veh("v861", "DT-861"), veh("v865", "DT-865"),
  veh("v900", "DT-900")];

const prog = (id, name, miles, months, sort) => ({ id, name, category: "", interval_miles: miles,
  interval_months: months, lead_miles: null, lead_days: null, est_hours: 1, applies_to: null,
  active: true, sort_order: sort });
const programs = [
  prog("svc", "15K service", 15000, null, 10),
  prog("gr", "Chassis lube / grease", 5000, null, 20),
  /* Sorted ahead of the 15K on purpose: the page has to find the 15K by
     what it is, not by being first in the list. */
  prog("dot", "DOT annual inspection", null, 12, 1),
  { ...prog("air", "Air filter", 30000, null, 40), active: false },
];

const due = (vehicle_id, truck, program_id, program, miles_remaining, last_odometer) => ({
  vehicle_id, truck, division: "DT", program_id, program, category: "",
  interval_miles: 5000, interval_months: null, est_hours: 1, lead_miles: 500, lead_days: 30,
  last_date: last_odometer == null ? null : "2026-10-01", last_odometer,
  last_by: last_odometer == null ? null : "Sam Testmechanic", last_engine_hours: null,
  current_odometer: 384754, odometer_date: TODAY,
  due_at_odometer: last_odometer == null ? null : last_odometer + 15000,
  miles_remaining, due_date: null, days_remaining: null,
  level: last_odometer == null ? "nobaseline" : miles_remaining <= 0 ? "over"
    : miles_remaining <= 1500 ? "soon" : "ok",
});

const rows = {
  tw_vehicles: vehicles,
  tw_pm_programs: programs,
  tw_pm_due: [
    /* DT-873 is 3,831 over on its grease: on the grease board, never
       on the 15K's. The DOT annual is on neither. */
    due("v873", "DT-873", "gr", "Chassis lube / grease", -3831, 375923),
    due("v873", "DT-873", "svc", "15K service", 300, 370000),
    due("v865", "DT-865", "svc", "15K service", 9000, 360000),
    due("v861", "DT-861", "svc", "15K service", 2635, 358000),
    due("v900", "DT-900", "svc", "15K service", null, null),
    { ...due("v865", "DT-865", "dot", "DOT annual inspection", -10, 1), level: "over" },
  ],
  tw_pm_completions: [{ id: "c0", vehicle_id: "v861", program_id: "gr", done_date: "2026-09-22",
    done_odometer: 373279, done_by: "Sam Testmechanic", hours: 0.5, engine_hours: null, note: null,
    created_at: "2026-09-23" }, { id: "c1", vehicle_id: "v873", program_id: "svc", done_date: "2026-11-19",
    done_odometer: 383625, done_by: "Pat Testmechanic", hours: 4, engine_hours: null, note: null,
    created_at: "2026-11-20" }],
  tw_odometer_log: [
    { id: "o1", vehicle_id: "v873", reading_date: TODAY, odometer: 383425, source: "motive" },
    /* DT-900 has three readings near today, and the right one is the
       middle: Motive's from yesterday. Today's is a typed one with a slip
       in it — exactly what the check exists to catch, so it is never the
       yardstick — and three days ago is further than yesterday. */
    { id: "o2", vehicle_id: "v900", reading_date: day(1), odometer: 51234, source: "motive" },
    { id: "o3", vehicle_id: "v900", reading_date: TODAY, odometer: 99999, source: "manual" },
    { id: "o4", vehicle_id: "v900", reading_date: day(3), odometer: 50500, source: "motive" },
  ],
  tw_mechanics: [{ id: MECH.id, name: MECH.name, email: MECH.email, active: true, pin_set: true }],
  tw_cost_codes: [{ code: "873", name: "Service", active: true, group: "Labour", code_group: "Labour" }],
  tw_parts: [], tw_parts_reorder: [],
  tw_shifts: [], tw_shift_days: [], tw_on_clock: [], tw_timecard_days: [],
  tw_time_entries: [], tw_hours: [], tw_work_log: [], tw_timecard_approvals: [],
  tw_defects: [], tw_work_orders: [], tw_work_order_crew: [], tw_defects_open: [],
  tw_tire_alerts: [], tw_tires_due_out: [], tw_part_requests: [], tw_time_entry_parts: [],
  tw_part_txns: [], tw_vendors: [],
};

try {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) {
  console.log(`SKIPPED — nothing serving ${URL_} (${e.message}).`);
  process.exit(3);
}

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 1300 } });
await ctx.addInitScript(new Function(
  `localStorage.setItem("tirewear:who", ${JSON.stringify(MECH.email)});`
  + `sessionStorage.setItem("tirewear:timecard-unlocked", ${JSON.stringify(
      JSON.stringify({ id: MECH.id, name: MECH.name, email: MECH.email }))});`));
const { writes } = await fakeRest(ctx, { rows });
const pmPosts = () => writes.filter((w) => w.table === "tw_pm_completions" && w.method === "POST")
  .flatMap((w) => [].concat(w.body));

const page = await ctx.newPage();
const crashes = [];
page.on("pageerror", (e) => crashes.push(String(e)));

await page.goto(URL_, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
/* PM sits behind More on a narrow header and in line on a wide one. */
const pmTab = page.getByRole("button", { name: "PM", exact: true }).first();
if (!(await pmTab.isVisible().catch(() => false))) {
  await page.getByRole("button", { name: /^More/ }).first().click().catch(() => {});
  await page.waitForTimeout(300);
}
await page.getByRole("button", { name: "PM", exact: true }).first().click();
await page.waitForTimeout(1500);

if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/pm-due.png`, fullPage: true });
console.log("── the 15K service, then the grease ──");
const board = (name) => page.locator(`[data-board="${name}"]`);
let t = await board("15K service").innerText();
const tg = await board("Chassis lube / grease").innerText();
ok("the 15K board has no grease on it", !/Chassis lube/.test(t), t.slice(0, 300));
ok("the grease has its own board, under the 15K",
  /Chassis lube \/ grease: 1 overdue · 0 due soon/.test(tg), tg.slice(0, 300));
ok("…with DT-873, 3,831 over", /DT-873[\s\S]*3,831 mi over/.test(tg), tg);
ok("…its own column heading", /Last grease/i.test(tg) && /Last 15K/i.test(t), tg.slice(0, 400));
ok("the DOT annual is on neither", !/DOT annual/.test(await page.locator("main").innerText()));
const order = await page.locator("[data-board]").evaluateAll((els) => els.map((e) => e.dataset.board));
ok("the 15K comes first", order.join(" | ") === "15K service | Chassis lube / grease", order.join(" | "));
await page.getByPlaceholder("Find a truck").fill("DT-861");
await page.waitForTimeout(300);
ok("one search box finds a truck on both boards",
  !/DT-873/.test(await board("Chassis lube / grease").innerText())
  && /DT-861/.test(await board("15K service").innerText()),
  await board("Chassis lube / grease").innerText());
ok("…there is only the one box", (await page.getByPlaceholder("Find a truck").count()) === 1);
await page.getByPlaceholder("Find a truck").fill("");
await page.waitForTimeout(300);
ok("the header is the 15K", /15K service: 0 overdue · 1 due soon/.test(t),
  (t.match(/[^\n]*overdue[^\n]*/) || [""])[0]);
ok("…and says what is next after it", /Next up DT-861, 2,635 miles to go/.test(t),
  (t.match(/Next up[^\n]*/) || [""])[0]);

/* The card around a table: the innermost div holding both its heading
   and a table. Outer wrappers hold the heading too, and come first. */
const table = (title) => board("15K service").locator("div")
  .filter({ has: page.getByText(new RegExp(`^${title} · \\d+$`, "i")) })
  .filter({ has: page.locator("table") }).last().locator("tbody tr");
const dueRows = (await table("Due now").allInnerTexts()).map((x) => x.replace(/\s+/g, " "));
ok("Due now is DT-873 alone", dueRows.length === 1 && /DT-873/.test(dueRows[0]), dueRows.join(" | "));
ok("…300 miles to go, due at 385,000", /385,000/.test(dueRows[0]) && /300 mi to go/.test(dueRows[0]),
  dueRows[0]);
const coming = (await table("Coming up").allInnerTexts()).map((x) => x.replace(/\s+/g, " "));
ok("Coming up lists the rest, nearest first",
  coming.length === 2 && /DT-861/.test(coming[0]) && /DT-865/.test(coming[1]), coming.join(" | "));

ok("a unit with no 15K on record is counted", /1 unit has no 15K service on record/.test(t),
  (t.match(/[^\n]*on record[^\n]*/) || [""])[0]);
await page.getByRole("button", { name: "Show the 1" }).click();
await page.waitForTimeout(300);
await page.getByRole("button", { name: "DT-900", exact: true }).click();
await page.waitForTimeout(800);
t = await page.locator("body").innerText();
ok("…and tapping it opens Record on DT-900 with the 15K ticked",
  /Record a service[\s\S]*DT-900/.test(t) && /Record service/i.test(t), t.slice(-600));
await page.getByRole("button", { name: "Cancel" }).click();
await page.waitForTimeout(400);

console.log("\n── recording from the board ──");
await page.locator("tbody tr").filter({ hasText: "DT-873" }).first()
  .getByRole("button", { name: "Record" }).click();
await page.waitForTimeout(800);
t = await page.locator("body").innerText();
ok("the dialog opens on DT-873", /Record a service[\s\S]*DT-873/.test(t));
const on = async (b) => /rgb\(255, 255, 255\)/.test(await b.evaluate((e) => getComputedStyle(e).color));
ok("…with the 15K ticked", await on(page.getByRole("button", { name: "15K service", exact: true }).first()));
ok("…and nothing else", !(await on(page.getByRole("button", { name: "Chassis lube / grease", exact: true }).first())));
ok("…and the turned-off Air filter is not offered",
  (await page.getByRole("button", { name: "Air filter", exact: true }).count()) === 0);
ok("the odometer box shows Motive's reading", (await page.getByPlaceholder("Motive: 383,425").count()) === 1);

const odoBox = page.getByLabel("Odometer").last();
await odoBox.fill("283625");
await page.waitForTimeout(300);
t = await page.locator("body").innerText();
ok("283,625 is caught", /Motive reads 383,425\. 283,625 is 99,800 miles less/.test(t),
  (t.match(/Motive reads[^\n]*/) || [""])[0]);
const saveBtn = page.getByRole("button", { name: /^Record (\d services|service)$/ });
ok("…and the save is held", await saveBtn.isDisabled());
await page.getByRole("button", { name: "Use 383,425" }).click();
await page.waitForTimeout(300);
ok("Use 383,425 puts Motive's number in", (await odoBox.inputValue()) === "383425", await odoBox.inputValue());
ok("…and the save is free", !(await saveBtn.isDisabled()));
await saveBtn.click();
await page.waitForTimeout(1200);
let posted = pmPosts();
ok("the 15K is recorded once", posted.length === 1 && posted[0].program_id === "svc", JSON.stringify(posted));
ok("…on DT-873 at 383,425", posted[0]?.vehicle_id === "v873" && posted[0]?.done_odometer === 383425,
  JSON.stringify(posted[0]));

console.log("\n── the timecard notices a grease ──");
await page.getByRole("button", { name: "Timecard", exact: true }).first().click();
await page.waitForTimeout(1800);
const unit = page.getByLabel("Equipment").first();
await unit.click();
await unit.fill("900");
await page.waitForTimeout(400);
await unit.press("Enter");
await page.waitForTimeout(500);
await page.getByLabel("Hours on this unit").first().fill("1");
await page.getByLabel("Charge the time to").first().selectOption("873");
await page.getByLabel("Work performed").first().fill("Greased");
await page.waitForTimeout(1200);

const pmType = page.getByRole("button", { name: "PM service", exact: true }).first();
ok("writing Greased ticks PM service", await on(pmType));
const greaseChip = page.getByRole("button", { name: "Chassis lube / grease", exact: true }).first();
ok("…and the grease", (await greaseChip.count()) === 1 && await on(greaseChip));
const svcChip = page.getByRole("button", { name: "15K service", exact: true }).first();
ok("…and not the 15K", !(await on(svcChip)));
t = await page.locator("body").innerText();
ok("it says the blank odometer will be Motive's", /recorded at Motive's 51,234/.test(t),
  (t.match(/[^\n]*Motive's[^\n]*/) || [""])[0]);

const before = pmPosts().length;
await page.getByRole("button", { name: "Save timecard" }).click();
await page.waitForTimeout(2000);
posted = pmPosts().slice(before);
ok("saving the card records the grease", posted.length === 1 && posted[0].program_id === "gr",
  JSON.stringify(posted));
ok("…on DT-900 at Motive's 51,234", posted[0]?.vehicle_id === "v900" && posted[0]?.done_odometer === 51234,
  JSON.stringify(posted[0]));
ok("…by the mechanic", posted[0]?.done_by === MECH.name, posted[0]?.done_by);
ok("Motive's own reading is not written back as a manual one",
  !writes.some((w) => w.table === "tw_odometer_log" && w.method === "POST"),
  JSON.stringify(writes.filter((w) => w.table === "tw_odometer_log")));

ok("nothing threw", crashes.length === 0, crashes.join(" | "));
await browser.close();
console.log(bad ? `\n${bad} failed` : "\nall good");
process.exit(bad ? 1 : 0);
