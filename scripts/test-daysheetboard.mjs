/* Read my day sheet, in a real browser on a phone.
   ─────────────────────────────────────────────────────────────────
   scripts/test-daysheet.mjs holds the reading and matching rules. This
   drives the screen: READ MY SHEET on the Timecard, a photo taken, the
   lines shown with the ones that need a look on top, Save held off
   until every line has a truck, hours and a cost code, the hours put
   against the clock — and nothing written until Save. Then the lines,
   the photo and the record tying them together, and the photo on the day.

   The reader and photo storage are faked here; no key is needed.

   Run the built app first:
     VITE_SUPABASE_URL=https://example.supabase.co \
     VITE_SUPABASE_ANON_KEY=placeholder npm run build
     npx vite preview --port 4173 &
     node scripts/test-daysheetboard.mjs
*/
import { chromium, devices } from "playwright-core";
import { fakeRest, CHROME } from "./_fakerest.mjs";
import { todayISO } from "../src/day.js";
import { tidy } from "../netlify/functions/lib/sheet.mjs";

const URL_ = process.env.APP_URL || "http://localhost:4173/";
let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const TODAY = todayISO();
const MECH = { id: "m1", name: "Pat Testmechanic", email: "pat.testmechanic@theallen.com" };
const veh = (id, number) => ({ id, number, make: "Mack", model: "Granite", model_year: "2022",
  division: number.slice(0, 2), axle_config: "dump12", motive_vehicle_id: null, motive_asset_id: null,
  active: true, notes: null, created_at: "2026-01-01", updated_at: "2026-01-01" });
const code = (c, name, group, sort) => ({ code: c, name, code_group: group, active: true, sort_order: sort, job_number: null });

const rows = {
  tw_vehicles: [veh("v1804", "DT-1804"), veh("v1864", "DT-1864"), veh("v1802", "DT-1802"),
    veh("v1812", "DT-1812"), veh("v1822", "DT-1822"), veh("v1134", "HT-1134")],
  tw_mechanics: [{ id: MECH.id, name: MECH.name, email: MECH.email, active: true, pin_set: true }],
  tw_cost_codes: [code("873", "Service", "Vehicle", 1), code("878", "Tire Group", "Vehicle", 2),
    code("805", "Cab / Body / Cosmetic", "Vehicle", 3), code("800", "Brake System", "Vehicle", 4),
    code("SHOP-CF", "Clays Ferry Shop", "Shop", 5), code("SHOP-NIC", "Nicholasville Shop", "Shop", 6)],
  tw_work_orders: [{ id: "w1", wo_number: "WO-26-0213", kind: "other", source_key: "manual:w1",
    vehicle_id: "v1864", unit_number: "DT-1864", title: "Mirror", detail: null, priority: "normal",
    state: "open", assigned_to: null, assigned_name: null, assigned_at: null, started_at: null,
    completed_at: null, completed_by: null, completion_note: null, created_by: "Sam",
    created_at: "2026-12-01T15:00:00Z", updated_at: "2026-12-01T15:00:00Z", hold_reason: null, hold_since: null }],
  tw_work_order_crew: [],
  tw_shift_days: [{ id: "s1", mechanic_id: MECH.id, work_date: TODAY, started_at: `${TODAY}T11:00:00Z`,
    ended_at: `${TODAY}T20:30:00Z`, lunch_minutes: 30, clock_hours: 9, open: false, created_at: `${TODAY}T11:00:00Z` }],
  tw_parts: [], tw_parts_reorder: [], tw_shifts: [], tw_on_clock: [], tw_timecard_days: [],
  tw_time_entries: [], tw_hours: [], tw_pm_programs: [], tw_work_log: [], tw_timecard_approvals: [],
  tw_defects: [], tw_defects_open: [], tw_pm_due: [], tw_tire_alerts: [], tw_tires_due_out: [],
  tw_part_requests: [], tw_time_entry_parts: [], tw_part_txns: [], tw_vendors: [], tw_day_sheets: [],
};

/* What the reader hands back for the sheet in the mockup: one truck
   number that is not a truck, one with a smudged digit, and 8.5 hours
   against 9 on the clock. */
const L = (unit, h, what, kind, cc, over = {}) => ({ unit, hours_written: h, hours: Number(h) || 0.5, what,
  parts: null, work_order: null, kind, cost_code: cc, unclear: null, ...over });
const SHEET = tidy({ readable: true, problem: null, name: "Pat M.", date: null, lines: [
  L("DT-1804", "2.5", "15K service, greased", "PM service", "873", { parts: "oil filter, fuel filter" }),
  L("DT-1846", "3", "replaced L/S mirror + marker lights", "Repair", "805", { work_order: "26-0213", parts: "mirror 2" }),
  L("HT-1134", "1.5", "air leak at brake valve", "Repair", "800", { parts: "valve kit" }),
  L("Shop", "1", "parts run to Napa", "Shop time", null),
  L("DT-18?2", "1/2", "checked tires", "Tires", "878", { unclear: "truck number smudged" }),
] }, rows.tw_cost_codes.map((c) => ({ code: c.code, name: c.name, group: c.code_group })));

try {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) {
  console.log(`SKIPPED — nothing serving ${URL_} (${e.message}).`);
  process.exit(3);
}

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
await ctx.addInitScript(new Function(
  `localStorage.setItem("tirewear:who", ${JSON.stringify(MECH.email)});`
  /* The shop this mechanic books shop time to, as the equipment card
     remembers it. */
  + `localStorage.setItem("tirewear:lastshop", "SHOP-CF");`
  + `sessionStorage.setItem("tirewear:timecard-unlocked", ${JSON.stringify(
      JSON.stringify({ id: MECH.id, name: MECH.name, email: MECH.email }))});`));
const { writes } = await fakeRest(ctx, { rows });

await ctx.route("**/rest/v1/tw_hours*", async (route) => {
  if (route.request().method() !== "GET") return route.fallback();
  const vh = Object.fromEntries(rows.tw_vehicles.map((v) => [v.id, v]));
  rows.tw_hours = rows.tw_time_entries.map((t) => ({
    id: t.id, work_date: t.work_date, hours: t.hours, cost_code: t.cost_code,
    where_worked: t.where_worked, work_order: t.work_order, note: t.note, defect_id: t.defect_id,
    mechanic_id: t.mechanic_id, mechanic: MECH.name, mechanic_email: MECH.email,
    vehicle_id: t.vehicle_id, unit: vh[t.vehicle_id]?.number ?? t.unit_label ?? null,
    division: "DT", cost_code_name: "", code_group: "Vehicle",
    work_types: t.work_types, unit_seconds: t.unit_seconds, stints: t.stints,
    work_performed: t.work_performed, created_at: t.created_at, job_location: t.job_location,
  }));
  return route.fallback();
});

let answer = { ok: true, sheet: SHEET };
const reads = [];
await ctx.route("**/.netlify/functions/sheet-read", async (route) => {
  reads.push(JSON.parse(route.request().postData() || "{}"));
  await route.fulfill({ status: answer.ok ? 200 : 422, headers: { "content-type": "application/json" },
    body: JSON.stringify(answer) });
});
const uploads = [];
await ctx.route("**/storage/v1/object/**", async (route) => {
  const u = route.request().url();
  if (/\/object\/sign\//.test(u)) {
    const body = JSON.parse(route.request().postData() || "{}");
    return route.fulfill({ status: 200, headers: { "content-type": "application/json" },
      body: JSON.stringify((body.paths || []).map((p) => ({ path: p, signedURL: `/fake/${p}`, error: null }))) });
  }
  uploads.push(u);
  await route.fulfill({ status: 200, headers: { "content-type": "application/json" },
    body: JSON.stringify({ Key: "day-sheets/x.jpg", Id: "1" }) });
});

/* A real picture, so the phone's own shrinking runs on it. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC", "base64");
const photo = { name: "sheet.png", mimeType: "image/png", buffer: PNG };

const page = await ctx.newPage();
const crashes = [];
page.on("pageerror", (e) => crashes.push(String(e)));
const body = async () => (await page.locator("body").innerText()).replace(/[ \t]+/g, " ");
const posts = (t) => writes.filter((w) => w.table === t && w.method === "POST");

await page.goto(URL_, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
await page.getByRole("navigation", { name: "Phone menu" }).getByRole("button", { name: "Timecard", exact: true }).click();
await page.waitForTimeout(1200);

console.log("── on the Timecard ──");
ok("Read my day sheet is there", /Read my day sheet/.test(await body()));
const read = page.getByRole("button", { name: /READ MY SHEET/ });
ok("…with a big button", ((await read.boundingBox())?.height || 0) >= 50);
ok("…a way to print blank sheets", await page.getByRole("link", { name: "Print blank day sheets" }).count() === 1);
ok("…and a way to use a photo already taken", await page.getByRole("button", { name: "Pick a photo you already took" }).count() === 1);
ok("the camera opens straight to the camera", await page.locator("[data-sheet-camera]").getAttribute("capture") === "environment");

console.log("── a sheet that cannot be read ──");
answer = { ok: false, error: "That doesn't look like a day sheet. Take the picture again with the whole sheet in view." };
await page.locator("[data-sheet-camera]").setInputFiles(photo);
await page.waitForTimeout(1200);
ok("the reason is said", /doesn't look like a day sheet/.test(await body()));
ok("…and nothing is up for checking", await page.locator("[data-day-sheet-review]").count() === 0);

console.log("── the sheet read ──");
answer = { ok: true, sheet: SHEET };
await page.locator("[data-sheet-camera]").setInputFiles(photo);
await page.locator("[data-day-sheet-review]").waitFor({ timeout: 8000 });
await page.waitForTimeout(500);
ok("the reader was asked for this mechanic", reads.at(-1)?.mechanicId === MECH.id && !!reads.at(-1)?.image,
  JSON.stringify(Object.keys(reads.at(-1) || {})));
const t = await body();
ok("five lines to check", /Check these 5 lines/.test(t));
ok("nothing is saved yet, and it says so", /Nothing is saved yet/.test(t) && posts("tw_time_entries").length === 0);
const order = await page.locator("[data-sheet-line]").evaluateAll((els) => els.map((e) => e.dataset.sheetLine));
ok("the two that need a look are on top", order.slice(0, 2).join() === "DT-1846,DT-18?2", order.join());
ok("DT-1846 is not a truck, and the work order says which it is", /No truck DT-1846/.test(t) && /WO-26-0213 is on DT-1864/.test(t));
ok("the smudged number is asked", /Couldn't read the truck number/.test(t));
ok("half an hour short of the clock is said", /Half an hour on the clock isn't on any line/.test(t));
const save = page.locator("[data-sheet-save]");
ok("Save is held off while two lines need fixing", await save.isDisabled() && /FIX 2 LINES TO SAVE/.test(await save.innerText()));

/* Typing in a line keeps the cursor: every keystroke used to be able
   to throw the box away if the card were remounted. */
const what = page.locator('[data-sheet-line="DT-1804"] input').nth(2);
await what.click();
await what.press("End");
await what.type(" and washed", { delay: 20 });
ok("typing in a line keeps going", (await what.inputValue()) === "15K service, greased and washed", await what.inputValue());

await page.locator('[data-sheet-line="DT-1846"] [data-pick="DT-1864"]').click();
await page.waitForTimeout(200);
ok("one tap fixes the truck", /FIX 1 LINE TO SAVE/.test(await save.innerText()));
ok("…and the line stays where it was", (await page.locator("[data-sheet-line]").first().getAttribute("data-sheet-line")) === "DT-1846");
await page.locator('[data-sheet-line="DT-18?2"] [data-pick="DT-1812"]').click();
await page.waitForTimeout(200);
ok("all fixed: Save is on", !(await save.isDisabled()) && /SAVE 5 LINES/.test(await save.innerText()));
ok("still nothing written", posts("tw_time_entries").length === 0 && uploads.length === 0);

await save.click();
await page.waitForTimeout(2000);

console.log("── saved ──");
const ents = posts("tw_time_entries").map((w) => w.body);
ok("five lines on the timecard", ents.length === 5, ents.length);
const on = (v) => ents.find((e) => e.vehicle_id === v);
ok("DT-1846 went on DT-1864, the truck that was picked", on("v1864")?.hours === 3 && on("v1864")?.cost_code === "805"
  && on("v1864")?.work_order === "WO-26-0213", JSON.stringify(on("v1864")));
ok("the smudged one went on DT-1812", on("v1812")?.hours === 0.5 && on("v1812")?.cost_code === "878");
ok("the PM line is a PM, with what was typed", on("v1804")?.work_types?.join() === "PM service"
  && /and washed · Parts: oil filter/.test(on("v1804")?.work_performed || ""), JSON.stringify(on("v1804")));
const shopLine = ents.find((e) => !e.vehicle_id);
ok("shop time on the shop this mechanic uses", shopLine?.unit_label === "Parts run / pickup" && shopLine?.cost_code === "SHOP-CF",
  JSON.stringify(shopLine));
ok("every line for this mechanic, today", ents.every((e) => e.mechanic_id === MECH.id && e.work_date === TODAY));
ok("the photo was kept, in the day sheets store", uploads.some((u) => /day-sheets\/m1\//.test(u)), uploads.join(" "));
const rec = posts("tw_day_sheets")[0]?.body;
ok("the record ties the photo to the five lines", rec?.mechanic_id === MECH.id && rec?.work_date === TODAY
  && rec?.entry_ids?.length === 5 && /^m1\//.test(rec?.photo_path || ""), JSON.stringify(rec));
const after = await body();
ok("it says it saved", /5 lines saved from your day sheet/.test(after));
ok("the photo shows on the day", await page.locator("[data-day-sheet-photos]").count() === 1
  && /Day sheet photo/.test(after) && /5 lines entered from it/.test(after));
ok("the lines are on the day", /DT-1864/.test(after) && /HT-1134/.test(after));

ok("no crashes", crashes.length === 0, crashes.join(" | "));
await browser.close();
console.log(bad ? `\n${bad} check(s) failed` : "\nall day sheet screen checks pass");
process.exit(bad ? 1 : 0);
