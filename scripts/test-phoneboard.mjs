/* The app on a phone, in a real browser.
   ─────────────────────────────────────────────────────────────────
   Under 640px wide (usePhone.js) the frame changes so a mechanic can
   use it one-handed:

   - a bar of five big buttons along the bottom: Home, Timecard, Jobs,
     Defects, More — with the counts on Jobs and Defects
   - the page's name across the top, no tabs, no breadcrumb
   - Home says whether you are on the clock, or offers Clock in, then
     big buttons to the pages — no dashboard counts on a phone or iPad
   - work orders, PM due and defects are cards, not tables, and the
     whole work order card opens the order
   - More lists every other page as a big row
   - an iPad keeps the full layout: no bottom bar, but the same plain
     home; a computer keeps the dashboard

   Run the built app first:
     VITE_SUPABASE_URL=https://example.supabase.co \
     VITE_SUPABASE_ANON_KEY=placeholder npm run build
     npx vite preview --port 4173 &
     node scripts/test-phoneboard.mjs
*/
import { chromium } from "playwright-core";
import { fakeRest, CHROME } from "./_fakerest.mjs";

const URL_ = process.env.APP_URL || "http://localhost:4173/";
let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const NOW = Date.now();
const ago = (d) => new Date(NOW - d * 86400000).toISOString();
const ME = { id: "m1", name: "Pat Testmechanic", email: "pat.testmechanic@theallen.com" };
const veh = (id, number) => ({ id, number, make: "Kenworth", model: "T880", model_year: 2024,
  division: "DT", axle_config: "dump12", motive_vehicle_id: null, active: true, notes: null,
  created_at: "2026-01-01", updated_at: "2026-01-01" });
const defect = (id, unit, note, safety = "ok") => ({
  id, vehicle_id: "v1", unit_number: unit, category: "Brakes", note, driver: null,
  source: "motive", state: "open", safety, severity: safety === "unsafe" ? "major" : "minor",
  defect_key: `k-${id}`, first_reported: ago(2).slice(0, 10), last_reported: ago(1).slice(0, 10), report_count: 1,
  priority: "", work_order: "", claimed_by: null, claimed_at: null, repaired_by: null, repaired_at: null,
  repair_note: null, repair_hours: null, closed_at: null, location: null, created_at: ago(2),
  created_by: null, updated_at: ago(1), photo_path: null, odometer: null, inspection_type: null,
  photo_checked_at: null, photo_attempts: 0 });
const order = (id, unit, wo, title, state) => ({
  id, vehicle_id: "v1", unit_number: unit, wo_number: wo, kind: "repair", title, detail: "",
  priority: "today", state, created_at: ago(1), started_at: null, completed_at: null, completed_by: null,
  completion_note: null, assigned_to: null, assigned_name: null, assigned_at: null, hold_reason: null,
  hold_since: null, source_key: null, created_by: null, updated_at: ago(1) });
const pm = (vid, truck, pid, program, level, left) => ({
  vehicle_id: vid, truck, division: "DT", program_id: pid, program, category: "", level,
  due_date: null, due_at_odometer: 410000, miles_remaining: left, days_remaining: null,
  interval_miles: 5000, interval_months: null, lead_miles: 500, lead_days: null, est_hours: 1,
  last_date: "2026-10-01", last_odometer: 395000, last_by: "Sam Testmechanic", last_engine_hours: null,
  current_odometer: 409500, odometer_date: ago(0).slice(0, 10) });

const rowsFor = (onClock) => ({
  tw_vehicles: [veh("v1", "DT-900"), veh("v2", "DT-901")],
  tw_defects: [defect("d1", "DT-900", "Air leak at rear brake chamber", "unsafe"),
    defect("d2", "DT-901", "Right marker light out")],
  tw_work_orders: [order("w1", "DT-900", "WO-26-0201", "Air leak rear brake chamber", "open"),
    order("w2", "DT-901", "WO-26-0202", "Marker light out", "in progress")],
  tw_pm_programs: [
    { id: "k", name: "15K service", category: "", interval_miles: 15000, interval_months: null, lead_miles: 1500,
      lead_days: null, est_hours: 3, applies_to: null, active: true, sort_order: 10 },
    { id: "g", name: "Chassis lube / grease", category: "", interval_miles: 5000, interval_months: null,
      lead_miles: 500, lead_days: null, est_hours: 1, applies_to: null, active: true, sort_order: 20 }],
  tw_pm_due: [pm("v1", "DT-900", "k", "15K service", "soon", 300),
    pm("v2", "DT-901", "g", "Chassis lube / grease", "over", -1400)],
  tw_mechanics: [{ id: ME.id, name: ME.name, email: ME.email, active: true, pin_set: true }],
  tw_on_clock: onClock ? [{ id: "s1", mechanic_id: ME.id, mechanic: ME.name, mechanic_email: ME.email,
    started_at: new Date(new Date().setHours(6, 2, 0, 0)).toISOString(), started_on: ago(0).slice(0, 10),
    stale: false, note: null, in_lat: null, in_lng: null, in_accuracy_m: null, in_geo_note: null }] : [],
  tw_work_log: [], tw_tires: [], tw_tire_wear: [], tw_parts: [], tw_parts_reorder: [],
  tw_pm_completions: [], tw_odometer_log: [], tw_work_order_crew: [], tw_cost_codes: [],
  tw_settings: [{ id: true, pull_steer_32nds: 6, pull_other_32nds: 4, default_new_depth: 28,
    dual_match_32nds: 4, alert_emails: [], updated_at: "2026-01-01" }],
});

try {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) {
  console.log(`SKIPPED — nothing serving ${URL_} (${e.message}).`);
  process.exit(3);
}

const browser = await chromium.launch({ executablePath: CHROME });
const crashes = [];
async function open(viewport, onClock) {
  const ctx = await browser.newContext({ viewport, hasTouch: true, isMobile: viewport.width < 640 });
  await ctx.addInitScript(new Function(`localStorage.setItem("tirewear:who", ${JSON.stringify(ME.email)});`
    + `sessionStorage.setItem("tirewear:timecard-unlocked", ${JSON.stringify(JSON.stringify(ME))});`));
  const { writes } = await fakeRest(ctx, { rows: rowsFor(onClock) });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => crashes.push(String(e)));
  await page.goto(URL_, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1800);
  return { ctx, page, writes };
}

const PHONE = { width: 390, height: 844 };
let { ctx, page, writes } = await open(PHONE, false);
const bar = page.getByRole("navigation", { name: "Phone menu" });
const tap = async (name) => { await bar.getByRole("button", { name, exact: true }).click(); await page.waitForTimeout(900); };
const h1 = async () => (await page.locator("header h1").innerText()).trim();

console.log("── the frame ──");
const labels = (await bar.getByRole("button").allInnerTexts()).map((x) => x.replace(/\d+/g, "").trim());
ok("five big buttons along the bottom", labels.join(" | ") === "Home | Timecard | Jobs | Defects | More", labels.join(" | "));
const box = await bar.boundingBox();
ok("…pinned to the bottom of the screen", box && Math.abs(box.y + box.height - PHONE.height) < 2, JSON.stringify(box));
const sizes = await bar.getByRole("button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
ok("…each at least 60px tall", sizes.every((h) => h >= 60), sizes.join(","));
ok("no tabs across the top", (await page.getByRole("navigation", { name: "Sections" }).count()) === 0);
ok("no breadcrumb", (await page.getByLabel("You are here").count()) === 0);
ok("the page's name in the top bar", (await h1()) === "Home", await h1());
const barText = await bar.innerText();
ok("Defects and Jobs carry their counts", /2\s*Defects|Defects[\s\S]*2/.test(barText) && /Jobs/.test(barText), barText);

console.log("\n── home ──");
let t = await page.locator("main").innerText();
ok("not on the clock: a big Clock in", /Clock in/.test(t), t.slice(0, 200));
ok("…and the shortcuts", /Find a truck/.test(t) && /PM & grease/.test(t));
ok("…and a big button for each place a mechanic goes",
  ["Jobs", "Defects", "PM & grease", "Find a truck", "Tires", "Parts"].every((x) =>
    t.includes(x)), t);
ok("no dashboard: no count cards", (await page.locator("main .dash-card").count()) === 0);
ok("…no numbers on the home screen", !/\d/.test(t), t);
ok("…and no recent activity", !/Lately|Recent activity/.test(t));
const doors = await page.getByRole("navigation", { name: "Go to" }).getByRole("button").evaluateAll(
  (els) => els.map((e) => [Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)]));
ok("…two across, each big enough for a thumb",
  doors.length === 6 && doors.every(([w, h]) => w > PHONE.width / 2 - 40 && h >= 90), JSON.stringify(doors));
await page.getByRole("button", { name: /Clock in/ }).click();
await page.waitForTimeout(900);
ok("Clock in opens the timecard", (await h1()) === "Timecard", await h1());

console.log("\n── jobs ──");
await tap("Jobs");
ok("Jobs opens work orders", (await h1()) === "Work orders", await h1());
ok("cards, not a table", (await page.locator("main table").count()) === 0);
const card = page.getByRole("button", { name: /Open WO-26-0201/ });
ok("a card per order, with the truck on it", /DT-900/.test(await card.innerText()));
const cw = (await card.boundingBox()).width;
ok("…the width of the screen", cw > PHONE.width - 40, cw);
ok("Number the open defects is not on a phone",
  !(await page.getByRole("button", { name: "NUMBER THE OPEN DEFECTS" }).isVisible()));
await card.click();
await page.waitForTimeout(900);
t = await page.locator("main").innerText();
ok("tapping the card opens the order", /ALL WORK ORDERS/.test(t) && /WO-26-0201/.test(t), t.slice(0, 200));
const doneBtn = page.getByRole("button", { name: "DONE", exact: true });
ok("…its buttons two across and big", (await doneBtn.boundingBox()).height >= 50
  && (await doneBtn.boundingBox()).width > PHONE.width / 2 - 40, JSON.stringify(await doneBtn.boundingBox()));

console.log("\n── defects ──");
await tap("Defects");
const row = page.locator("main").locator("div", { hasText: "Air leak at rear brake chamber" })
  .filter({ has: page.getByRole("button", { name: "Mark repaired" }) }).last();
const note = await row.getByText("Air leak at rear brake chamber").boundingBox();
const mark = await row.getByRole("button", { name: "Mark repaired" }).boundingBox();
ok("Mark repaired sits under the write-up, not beside it", mark.y > note.y + note.height - 1,
  `note ${JSON.stringify(note)} button ${JSON.stringify(mark)}`);
ok("…and the write-up reads on one line", note.height < 30, JSON.stringify(note));

console.log("\n── more ──");
await tap("More");
const sheet = page.getByRole("dialog", { name: "All pages" });
t = await sheet.innerText();
ok("More lists the rest", ["Now", "PM", "Truck file", "Parts", "Tires", "Supervisor", "Help"].every((x) => t.includes(x)), t);
await sheet.getByRole("button", { name: /^PM/ }).click();
await page.waitForTimeout(1000);
ok("a row opens its page and the sheet goes", (await h1()) === "PM" && !(await sheet.isVisible()), await h1());
ok("PM due is cards too", (await page.locator("main table").count()) === 0);
const rec = page.getByRole("button", { name: "Record", exact: true }).first();
ok("…with Record the width of the card", (await rec.boundingBox()).width > PHONE.width - 80,
  JSON.stringify(await rec.boundingBox()));

ok("nothing was written", !writes.some((w) => w.method !== "GET"), JSON.stringify(writes.slice(0, 2)));
await ctx.close();

console.log("\n── on the clock ──");
({ ctx, page } = await open(PHONE, true));
t = await page.locator("main").innerText();
ok("home says since when", /On the clock[\s\S]*since 6:02/.test(t), t.slice(0, 200));
ok("…and offers no Clock in", !/^\s*Clock in\s*$/m.test(t));
await ctx.close();

console.log("\n── an iPad keeps the full layout ──");
({ ctx, page } = await open({ width: 820, height: 1180 }, false));
ok("no bottom bar", (await page.getByRole("navigation", { name: "Phone menu" }).count()) === 0);
ok("the tabs across the top", (await page.getByRole("navigation", { name: "Sections" }).count()) === 1);
ok("…and the breadcrumb", (await page.getByLabel("You are here").count()) === 1);
t = await page.locator("main").innerText();
t = await page.locator("main [data-home]").innerText();
ok("iPad home: Clock in and the big buttons", /Clock in/.test(t) && /Find a truck/.test(t) && /Parts/.test(t), t.slice(0, 200));
ok("…no dashboard on an iPad either", (await page.locator("main .dash-card").count()) === 0
  && !/\d/.test(t) && !/Recent activity/.test(t), t.slice(0, 300));
ok("…and it goes by Home", (await page.locator("main h1, h1").first().innerText()).trim() === "Home"
  || /Home/.test(await page.getByLabel("You are here").innerText()));
const ipadDoors = await page.getByRole("navigation", { name: "Go to" }).getByRole("button").evaluateAll(
  (els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size);
ok("…three across", ipadDoors === 2, ipadDoors);
await page.getByRole("button", { name: /Find a truck/ }).click();
await page.waitForTimeout(700);
ok("…a button opens its page", /Truck file/.test(await page.getByLabel("You are here").innerText()));
await ctx.close();

console.log("\n── a computer keeps the dashboard ──");
{
  const c = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await c.addInitScript(new Function(`localStorage.setItem("tirewear:who", ${JSON.stringify(ME.email)});`));
  await fakeRest(c, { rows: rowsFor(false) });
  const p = await c.newPage();
  p.on("pageerror", (e) => crashes.push(String(e)));
  await p.goto(URL_, { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(1800);
  ok("the count cards", (await p.locator("main .dash-card").count()) >= 6);
  ok("…and no big Clock in", (await p.getByRole("navigation", { name: "Go to" }).count()) === 0);
  await c.close();
}

ok("no crashes", crashes.length === 0, crashes.join(" | "));
await browser.close();
console.log(bad ? `\n${bad} check(s) FAILED` : "\nall checks passed");
process.exit(bad ? 1 : 0);
