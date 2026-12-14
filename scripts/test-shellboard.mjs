/* The frame and the Shop dashboard, in a real browser.
   ─────────────────────────────────────────────────────────────────
   Five tabs across the top, the open tab's pages down the left with
   their counts, a breadcrumb, and the Shop dashboard as the home page.
   scripts/test-dashboard.mjs holds the counting rules; this holds what
   only the page shows:

   - the app opens on the dashboard, and every card's number is right
   - a card opens the list it counts
   - the activity list carries the shop's work and NOT pay records
     (timecards and punches stay behind the Supervisor PIN)
   - a top tab changes the left menu; a menu item opens its page
   - the page you were on is remembered on the device
   - below 900px the left menu becomes a strip across the top
   - nothing is written

   Run the built app first:
     VITE_SUPABASE_URL=https://example.supabase.co \
     VITE_SUPABASE_ANON_KEY=placeholder npm run build
     npx vite preview --port 4173 &
     node scripts/test-shellboard.mjs
*/
import { chromium } from "playwright-core";
import { fakeRest, CHROME } from "./_fakerest.mjs";

const URL_ = process.env.APP_URL || "http://localhost:4173/";
let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const V = "v1";
const NOW = Date.now();
const ago = (days) => new Date(NOW - days * 86400000).toISOString();
const defect = (id, state, safety = "ok") => ({
  id, vehicle_id: V, unit_number: "DT-900", category: "Brakes", note: `Defect ${id}`, driver: null,
  source: "motive", state, safety, severity: safety === "unsafe" ? "major" : "minor",
  defect_key: `k-${id}`, first_reported: ago(2).slice(0, 10), last_reported: ago(2).slice(0, 10), report_count: 1,
  priority: "", work_order: "", claimed_by: null, claimed_at: null,
  repaired_by: state === "open" ? null : "tester", repaired_at: state === "open" ? null : ago(1),
  repair_note: null, repair_hours: null, closed_at: state === "closed" ? ago(1) : null,
  location: null, created_at: ago(2), created_by: null, updated_at: ago(1),
  photo_path: null, odometer: null, inspection_type: null, photo_checked_at: null, photo_attempts: 0 });
const order = (id, wo, state, o = {}) => ({
  id, vehicle_id: V, unit_number: "DT-900", wo_number: wo, kind: "repair", title: `Job ${wo}`,
  detail: "", priority: "today", state, created_at: ago(5), started_at: null,
  completed_at: null, completed_by: null, completion_note: null, assigned_to: null,
  assigned_name: null, assigned_at: null, hold_reason: null, hold_since: null,
  source_key: null, created_by: null, updated_at: ago(1), ...o });
const pm = (pid, program, level) => ({
  vehicle_id: V, truck: "DT-900", division: "DT", program_id: pid, program, category: "Engine",
  level, due_date: "2026-12-01", due_at_odometer: 410000, miles_remaining: level === "over" ? -500 : 500,
  days_remaining: level === "over" ? -3 : 5, interval_miles: 15000, interval_months: null,
  lead_miles: 1000, lead_days: 7, est_hours: 2, last_date: "2026-06-01", last_odometer: 395000,
  last_by: "tester", last_engine_hours: null, current_odometer: 409500, odometer_date: "2026-12-01" });
const tire = (id, pos, removed) => ({
  id, vehicle_id: V, position: pos, brand: "ACME", model: null, size: "11R24.5",
  tire_type: "virgin", retread_count: null, wheel_material: null, casing_id: null,
  mounted_date: "2026-01-01", mounted_odometer: 1000, mounted_depth: 28, cost: 400,
  removed_date: removed, removed_odometer: removed ? 9000 : null, removed_reason: removed ? "Worn out" : null,
  notes: null, created_by: null, created_at: "2026-01-01" });
const part = (id, num, state) => ({
  id, part_number: num, name: `Part ${num}`, shop: "Main", category: "Filters", uom: "ea",
  on_hand: state === "out" ? 0 : state === "low" ? 1 : 10, allocated: 0, on_order: 0,
  available: state === "out" ? 0 : state === "low" ? 1 : 10, min_qty: 2, max_qty: 12, bin: "A1",
  unit_cost: 5, tags: [], tracked: true, active: true, created_at: ago(30), updated_at: ago(1),
  stock_state: state, suggested_order: state === "ok" ? 0 : 10, vendor_id: null });
const log = (id, type, summary, days) => ({
  id, occurred_at: ago(days), event_type: type, summary, unit_number: "DT-900",
  actor_name: "Tester", mechanic_id: null, vehicle_id: V, detail: {} });

const rows = {
  tw_vehicles: [{ id: V, number: "DT-900", make: "Kenworth", model: "T880", model_year: 2024,
    division: "DT", axle_config: "dump12", motive_vehicle_id: null, active: true, notes: null,
    created_at: "2026-01-01", updated_at: "2026-01-01" }],
  tw_defects: [defect("d1", "open", "unsafe"), defect("d2", "open"), defect("d3", "repaired"), defect("d4", "closed")],
  tw_work_orders: [
    order("w1", "WO-26-0101", "open"),
    order("w2", "WO-26-0102", "in progress", { hold_reason: "Waiting on parts", hold_since: ago(1) }),
    order("w3", "WO-26-0103", "done", { completed_at: ago(2), completed_by: "tester" }),
    order("w4", "WO-26-0104", "done", { completed_at: ago(20), completed_by: "tester" }),
    order("w5", "WO-26-0105", "cancelled"),
  ],
  /* Grease is overdue too. PM overdue counts the 15K board only and
     Grease overdue the grease board, so each card matches its board. */
  tw_pm_due: [pm("g1", "15K service", "over"), pm("g2", "Chassis lube / grease", "over"),
    pm("g3", "DOT annual inspection", "ok")],
  tw_pm_programs: [{ id: "g1", name: "15K service", category: "Engine", interval_miles: 15000 },
    { id: "g2", name: "Chassis lube / grease", category: "Chassis", interval_miles: 5000 },
    { id: "g3", name: "DOT annual inspection", category: "Safety", interval_months: 12 }],
  tw_pm_completions: [],
  tw_tires: [tire("t1", "1L", null), tire("t2", "3RO", null), tire("t3", "3RI", ago(3).slice(0, 10))],
  tw_tire_wear: [
    { tire_id: "t1", vehicle_id: V, position: "1L", last_depth: 5, miles_run: 8000, worn_32nds: 23,
      miles_per_32nd: 350, miles_per_mil: null },
    { tire_id: "t2", vehicle_id: V, position: "3RO", last_depth: 10, miles_run: 8000, worn_32nds: 18,
      miles_per_32nd: 450, miles_per_mil: null },
  ],
  tw_settings: [{ id: true, pull_steer_32nds: 6, pull_other_32nds: 4, default_new_depth: 28,
    dual_match_32nds: 4, alert_emails: [], updated_at: "2026-01-01" }],
  tw_parts_reorder: [part("p1", "F-1", "low"), part("p2", "F-2", "out"), part("p3", "F-3", "ok")],
  tw_on_clock: [{ id: "s1", mechanic_id: "m1", mechanic: "Tester One", mechanic_email: "t1@theallen.com",
    started_at: ago(0.1), started_on: ago(0.1).slice(0, 10), stale: false, note: null,
    in_lat: null, in_lng: null, in_accuracy_m: null, in_geo_note: null }],
  tw_work_log: [
    log("l1", "work_order_completed", "WO-26-0103 completed — Job WO-26-0103", 0.5),
    log("l2", "defect_closed", "DT-900 — Brakes closed: Motive shows it repaired", 1),
    /* Pay records: must never reach the dashboard. */
    log("l3", "timecard_saved", "PAYRECORD 8.00 hr on DT-900", 0.2),
    log("l4", "shift_corrected", "PAYRECORD punch changed", 0.1),
  ],
  tw_tread_readings: [], tw_odometer_log: [], tw_tire_brands: [], tw_mechanics: [],
  tw_hours: [], tw_tire_models: [],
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
const { writes } = await fakeRest(ctx, { rows });
const page = await ctx.newPage();
const crashes = [], rest400 = [];
page.on("pageerror", (e) => crashes.push(String(e)));
page.on("response", (r) => {
  if (r.url().includes("/rest/v1/") && r.status() === 400) rest400.push(r.url());
});

await page.goto(URL_, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(2200);
let t = await page.locator("body").innerText();

console.log("── the frame ──");
{ const tabs = (await page.getByRole("navigation", { name: "Sections" }).getByRole("button").allInnerTexts())
    .map((x) => x.trim());
  ok("five tabs across the top, in the shop's order",
    tabs.join(" | ") === "Shop | Timecard | Parts | Tires | Supervisor", tabs.join(" | ")); }
ok("it opens on the Shop dashboard", /Shop\s*\/\s*Dashboard/.test(t), t.slice(0, 300));
const crumb = async () => (await page.getByLabel("You are here").innerText()).replace(/\s+/g, " ").trim();
ok("…with a breadcrumb", (await crumb()) === "Shop / Dashboard", await crumb());
const side = page.locator("aside.side-rail");
const sideText = await side.innerText();
ok("the left menu lists the Shop pages",
  ["Dashboard", "Now", "Defects", "Work orders", "PM", "Truck file"].every((n) => sideText.includes(n)), sideText);
ok("…with the open defects counted beside Defects", /Defects\s*2/.test(sideText), sideText);
ok("…and the overdue PM beside PM: the 15K and the grease, both on PM → Due", /PM\s*2/.test(sideText), sideText);
ok("…and who is on the clock beside Now", /Now\s*1 on/.test(sideText), sideText);

console.log("\n── the dashboard ──");
/* SHOT_DIR=/some/dir saves what the page looked like at each step. */
const shot = async (name) => { if (process.env.SHOT_DIR)
  await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true }); };
await shot("dashboard");
const card = async (label) => (await page.locator(".dash-card", { hasText: label }).innerText())
  .replace(/\s+/g, " ");
const val = async (label) => ((await card(label)).match(new RegExp(`${label}\\s*(\\d+)`)) || [])[1];
ok("open defects: 2, one major", (await val("Open defects")) === "2" && /1 major/.test(await card("Open defects")),
  await card("Open defects"));
ok("work orders open: 2 (not done, not cancelled)", (await val("Work orders open")) === "2", await card("Work orders open"));
ok("…one on hold, one done this week", /1 on hold · 1 done last 7 days/.test(await card("Work orders open")),
  await card("Work orders open"));
ok("PM overdue: the 15K service only, not the overdue grease",
  (await val("PM overdue")) === "1" && /15K service · 0 more due soon/.test(await card("PM overdue")),
  await card("PM overdue"));
ok("grease overdue has its own card", (await val("Grease overdue")) === "1"
  && /Chassis lube \/ grease · 0 more due soon/.test(await card("Grease overdue")), await card("Grease overdue"));
ok("waiting on Motive: 1", (await val("Waiting on Motive")) === "1");
ok("tires at pull depth: the steer at 5/32", (await val("Tires at pull depth")) === "1",
  await card("Tires at pull depth"));
ok("…and the one pulled this month", /1 pulled in the last 30 days/.test(await card("Tires at pull depth")));
ok("parts to reorder: low and out", (await val("Parts to reorder")) === "2");
ok("on the clock: 1", (await val("On the clock")) === "1");

const act = await page.locator("section", { hasText: "Recent activity" }).innerText();
ok("recent activity shows the shop's work", /WO-26-0103 completed/.test(act) && /Brakes closed/.test(act), act);
ok("…and never a pay record", !/PAYRECORD/.test(act), act);

await page.locator(".dash-card", { hasText: "PM overdue" }).click();
await page.waitForTimeout(1200);
await shot("pm-due");
ok("a card opens the list it counts", (await crumb()) === "Shop / PM / Due", await crumb());
t = await page.locator("main").innerText();
ok("…and the page says the same number as the card", /15K service: 1 overdue · 0 due soon/.test(t), t.slice(0, 300));
ok("…and the grease card's number is the grease board's", /Chassis lube \/ grease: 1 overdue · 0 due soon/.test(t),
  (t.match(/[^\n]*grease:[^\n]*/) || [""])[0]);
t = await side.innerText();
ok("…and the left menu opens PM's own pages under it", /Due[\s\S]*History[\s\S]*Programs/.test(t), t);

console.log("\n── the other tabs ──");
await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Tires", exact: true }).click();
await page.waitForTimeout(1500);
t = await side.innerText();
ok("Tires lists its own pages down the left",
  ["Fleet", "Analysis", "Pulled tires", "Tire catalog", "Settings"].every((n) => t.includes(n)), t);
ok("…and none of the Shop's", !/Truck file/.test(t));
await side.getByRole("button", { name: /Pulled tires/ }).click();
await page.waitForTimeout(1000);
await shot("tires-pulled");
ok("a menu item opens its page", (await crumb()) === "Tires / Pulled tires", await crumb());
ok("…with its title", (await page.locator("main h1").innerText()) === "Pulled tires");

await page.getByRole("button", { name: "Help", exact: true }).click();
await page.waitForTimeout(800);
ok("Help opens from the ?", /Help/.test(await crumb()), await crumb());
ok("…and the left menu stays on the tab it came from", /Pulled tires/.test(await side.innerText()));

await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Tires", exact: true }).click();
await side.getByRole("button", { name: /Pulled tires/ }).click();
await page.waitForTimeout(600);
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForTimeout(2000);
ok("the page you were on is remembered", (await crumb()) === "Tires / Pulled tires", await crumb());

console.log("\n── an iPad standing up ──");
await page.setViewportSize({ width: 820, height: 1180 });
await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Shop", exact: true }).click();
await page.waitForTimeout(1200);
ok("the left menu gives way", !(await side.isVisible()));
const strip = page.locator("nav.side-strip");
ok("…to a strip of the same pages", (await strip.isVisible()) && /Defects/.test(await strip.innerText()));
await strip.getByRole("button", { name: /Defects/ }).click();
await page.waitForTimeout(1200);
await shot("ipad-defects");
ok("…that works", /Shop \/ Defects/.test(await crumb()), await crumb());

ok("no rejected reads", rest400.length === 0, rest400.join("\n    "));
ok("nothing was written", writes.length === 0, JSON.stringify(writes.slice(0, 2)));
console.log("\npage errors:", crashes.length ? crashes : "none");
bad += crashes.length;
await browser.close();
console.log(bad ? `\n${bad} check(s) FAILED` : "\nall checks passed");
process.exit(bad ? 1 : 0);
