/* The Snow removal tab, in a real browser.
   ─────────────────────────────────────────────────────────────────
   scripts/test-snowline.mjs holds the rules. This holds the tab: that it
   is on the Timecard, offers the two plow trucks, and that filling in a
   start time and hours writes what payroll needs — a line per truck on
   the SNOW code (job 100810, Madison Co.), out on the job — plus the
   day's punch from the start time, and only when there is no punch yet.

   Run the built app first:
     VITE_SUPABASE_URL=https://example.supabase.co \
     VITE_SUPABASE_ANON_KEY=placeholder npm run build
     npx vite preview --port 4173 &
     node scripts/test-snowboard.mjs
*/
import { chromium } from "playwright-core";
import { fakeRest, CHROME } from "./_fakerest.mjs";
import { todayISO } from "../src/day.js";

const URL_ = process.env.APP_URL || "http://localhost:4173/";
let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const TODAY = todayISO();
const day = (n) => new Date(Date.parse(TODAY + "T12:00:00Z") - n * 86400000).toISOString().slice(0, 10);
/* Yesterday, so a 3 a.m. start and eight and a half hours has finished. */
const RUN = day(1);
const PUNCHED = day(2);

const MECH = { id: "m1", name: "Pat Testmechanic", email: "pat.testmechanic@theallen.com" };
const veh = (id, number) => ({ id, number, make: "Mack", model: "GU713", model_year: "2019",
  division: "DT", axle_config: "dump12", motive_vehicle_id: null, motive_asset_id: null,
  active: true, notes: null, created_at: "2026-01-01", updated_at: "2026-01-01" });

const rows = {
  tw_vehicles: [veh("v864", "DT-864"), veh("v875", "DT-875"), veh("v899", "DT-899")],
  tw_mechanics: [{ id: MECH.id, name: MECH.name, email: MECH.email, active: true, pin_set: true }],
  tw_cost_codes: [
    { code: "873", name: "Service", active: true, code_group: "Vehicle", sort_order: 10, job_number: null },
    { code: "SNOW", name: "Snow Removal — Madison Co.", active: true, code_group: "Other",
      sort_order: 65, job_number: "100810.", job_name: "Madison Co. Snow Removal" },
  ],
  tw_parts: [], tw_parts_reorder: [],
  tw_shifts: [], tw_on_clock: [], tw_timecard_days: [],
  /* The day before has a punch already: a snow card on that day must
     not lay a second one on top of it. */
  tw_shift_days: [{ id: "s-old", mechanic_id: MECH.id, work_date: PUNCHED,
    started_at: `${PUNCHED}T11:00:00Z`, ended_at: `${PUNCHED}T19:00:00Z`, lunch_minutes: 0,
    clock_hours: 8, open: false, created_at: `${PUNCHED}T11:00:00Z` }],
  tw_time_entries: [], tw_hours: [], tw_pm_programs: [],
  tw_work_log: [], tw_timecard_approvals: [], tw_defects: [], tw_work_orders: [],
  tw_work_order_crew: [], tw_defects_open: [], tw_pm_due: [], tw_tire_alerts: [],
  tw_tires_due_out: [], tw_part_requests: [], tw_time_entry_parts: [], tw_part_txns: [],
  tw_vendors: [],
};

try {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) {
  console.log(`SKIPPED — nothing serving ${URL_} (${e.message}).`);
  process.exit(3);
}

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 1024, height: 1300 }, hasTouch: true });
await ctx.addInitScript(new Function(
  `localStorage.setItem("tirewear:who", ${JSON.stringify(MECH.email)});`
  + `sessionStorage.setItem("tirewear:timecard-unlocked", ${JSON.stringify(
      JSON.stringify({ id: MECH.id, name: MECH.name, email: MECH.email }))});`));
const { writes } = await fakeRest(ctx, { rows });

/* tw_hours is a view over tw_time_entries; the fake serves tables, so
   it is rebuilt from the table on every read, as test-driveboard does. */
await ctx.route("**/rest/v1/tw_hours*", async (route) => {
  if (route.request().method() !== "GET") return route.fallback();
  const vh = Object.fromEntries(rows.tw_vehicles.map((v) => [v.id, v]));
  rows.tw_hours = rows.tw_time_entries.map((t) => ({
    id: t.id, work_date: t.work_date, hours: t.hours, cost_code: t.cost_code,
    where_worked: t.where_worked, work_order: t.work_order, note: t.note, defect_id: t.defect_id,
    mechanic_id: t.mechanic_id, mechanic: MECH.name, mechanic_email: MECH.email,
    vehicle_id: t.vehicle_id, unit: vh[t.vehicle_id]?.number ?? t.unit_label ?? null,
    division: "DT", cost_code_name: "Snow Removal — Madison Co.", code_group: "Other",
    work_types: t.work_types, unit_seconds: t.unit_seconds, stints: t.stints,
    work_performed: t.work_performed, created_at: t.created_at, job_location: t.job_location,
  }));
  return route.fallback();
});

const page = await ctx.newPage();
const crashes = [];
page.on("pageerror", (e) => crashes.push(String(e)));

await page.goto(URL_, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
await page.getByRole("button", { name: "Timecard", exact: true }).first().click();
await page.waitForTimeout(800);
const tab = page.getByRole("button", { name: "Snow removal", exact: true }).first();
ok("Snow removal is a tab on the Timecard", (await tab.count()) === 1);
await tab.click();
await page.waitForTimeout(1500);

console.log("── the page ──");
let t = await page.locator("body").innerText();
ok("it names the job", /Snow removal · Job 100810, Madison Co\./.test(t), t.slice(0, 300));
ok("it asks for the start time", (await page.getByLabel("Start time for the day").count()) === 1);
ok("it offers DT-875", (await page.getByLabel("Hours on DT-875").count()) === 1);
ok("…and DT-864", (await page.getByLabel("Hours on DT-864").count()) === 1);
ok("…and no other truck", (await page.getByLabel("Hours on DT-899").count()) === 0);
ok("…and Clays Ferry Shop", (await page.getByLabel("Hours at Clays Ferry Shop").count()) === 1);
const go = page.getByRole("button", { name: "Put it on my card" });
ok("nothing to save yet", await go.isDisabled());

console.log("\n── a run with no punch that day ──");
await page.getByLabel("Day", { exact: true }).fill(RUN);
await page.waitForTimeout(1200);
t = await page.locator("body").innerText();
ok("it says the start time will be the punch", /your start time and finish become it/.test(t));
await page.getByLabel("Start time for the day").fill("03:00");
await page.getByLabel("Hours on DT-875").fill("5");
await page.getByLabel("Hours on DT-864").fill("3.5");
await page.getByLabel("Hours at Clays Ferry Shop").fill("1");
await page.getByLabel("What was done").fill("Plowed and salted Route 52");
await page.waitForTimeout(400);
t = await page.locator("body").innerText();
ok("it reads the run back", /Started 3:00 AM, 9\.50 hours on snow removal — finishing 12:30 PM/.test(t.replace(/\s+/g, " ")),
  (t.match(/Started[^\n]*/) || [""])[0]);
ok("…charged to the job", /Charged to job 100810, Madison Co\. on code SNOW/.test(t.replace(/\s+/g, " ")));
ok("the save is free", !(await go.isDisabled()));
await go.click();
await page.waitForTimeout(1800);

const posts = (table) => writes.filter((w) => w.table === table && w.method === "POST")
  .flatMap((w) => [].concat(w.body));
let lines = posts("tw_time_entries");
ok("a line per truck, and one for the shop", lines.length === 3, JSON.stringify(lines));
ok("…on the SNOW code", lines.every((l) => l.cost_code === "SNOW"));
ok("…on the day of the run", lines.every((l) => l.work_date === RUN));
ok("…the trucks out on the job", lines.filter((l) => l.vehicle_id).every((l) => l.where_worked === "field"));
const shopLine = lines.find((l) => !l.vehicle_id);
ok("the shop line is Clays Ferry Shop, in the shop, on the snow job",
  shopLine?.unit_label === "Clays Ferry Shop" && shopLine.where_worked === "shop"
  && shopLine.cost_code === "SNOW" && shopLine.hours === 1, JSON.stringify(shopLine));
ok("…with job 100810 Madison Co. on it", lines.every((l) => /^100810 — Madison Co\./.test(l.job_location)));
ok("…marked snow removal", lines.every((l) => (l.work_types || []).includes("Snow removal")));
const by = Object.fromEntries(lines.map((l) => [l.vehicle_id, l]));
ok("5 hours on DT-875, 3.5 on DT-864", by.v875?.hours === 5 && by.v864?.hours === 3.5,
  JSON.stringify(lines.map((l) => [l.vehicle_id, l.hours])));
ok("DT-875 ran first, from 3:00", by.v875?.stints?.[0]?.start === new Date(`${RUN}T03:00:00`).toISOString(),
  JSON.stringify(by.v875?.stints));
const punch = posts("tw_shifts");
ok("the day got its punch", punch.length === 1, JSON.stringify(punch));
ok("…3:00 to 12:30", punch[0]?.started_at === new Date(`${RUN}T03:00:00`).toISOString()
  && punch[0]?.ended_at === new Date(`${RUN}T12:30:00`).toISOString(), JSON.stringify(punch[0]));
t = await page.locator("body").innerText();
ok("it says so", /9\.50 hours on job 100810 are on your card, clocked 3:00 AM to 12:30 PM/.test(t),
  (t.match(/[^\n]*on your card[^\n]*/) || [""])[0]);
ok("the lines show under the form", /Snow removal on this day/i.test(t) && /DT-875/.test(t));

console.log("\n── a day that already has a punch ──");
await page.getByLabel("Day", { exact: true }).fill(PUNCHED);
await page.waitForTimeout(1200);
t = await page.locator("body").innerText();
ok("it says the punch is already there", /already have a punch for this day/.test(t));
await page.getByLabel("Start time for the day").fill("06:00");
await page.getByLabel("Hours on DT-864").fill("4");
await page.waitForTimeout(300);
await go.click();
await page.waitForTimeout(1500);
ok("the hours go on", posts("tw_time_entries").length === 4);
ok("no second punch", posts("tw_shifts").length === 1, JSON.stringify(posts("tw_shifts")));

ok("nothing threw", crashes.length === 0, crashes.join(" | "));
await browser.close();
console.log(bad ? `\n${bad} failed` : "\nall good");
process.exit(bad ? 1 : 0);
