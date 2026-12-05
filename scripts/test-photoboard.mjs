/* A mechanic's photos on a work order and on a PM, in a real browser.
   ─────────────────────────────────────────────────────────────────
   1. A work order's page has Photos: TAKE A PHOTO opens the camera, the
      photo is stored with what it is, and it shows on the page. Remove
      takes it off. A cancelled order takes none.
   2. Record a service takes photos before it is saved, and once the PM is
      recorded they are attached to it.
   3. A service already in the PM history can have a photo added.

   Storage is faked: the upload, the signing and the picture itself.

   Run the built app first:
     VITE_SUPABASE_URL=https://example.supabase.co \
     VITE_SUPABASE_ANON_KEY=placeholder npm run build
     npx vite preview --port 4173 &
     node scripts/test-photoboard.mjs
*/
import { chromium, devices } from "playwright-core";
import { fakeRest, CHROME } from "./_fakerest.mjs";
import { todayISO } from "../src/day.js";

const URL_ = process.env.APP_URL || "http://localhost:4173/";
let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const TODAY = todayISO();
const MECH = { id: "m1", name: "Pat Testmechanic", email: "pat.testmechanic@theallen.com" };
const veh = (id, number) => ({ id, number, make: "Mack", model: "Granite", model_year: "2022",
  division: "DT", axle_config: "dump12", motive_vehicle_id: null, motive_asset_id: null,
  active: true, notes: null, created_at: "2026-01-01", updated_at: "2026-01-01" });
const wo = (id, number, state) => ({ id, wo_number: number, kind: "other", source_key: `manual:${id}`,
  vehicle_id: "v873", unit_number: "DT-873", title: "Air leak at the rear", detail: null,
  priority: "normal", state, assigned_to: null, assigned_name: null, assigned_at: null,
  started_at: null, completed_at: null, completed_by: null, completion_note: null, created_by: "Sam",
  created_at: "2026-12-03T12:00:00Z", updated_at: "2026-12-03T12:00:00Z", hold_reason: null, hold_since: null });
const prog = (id, name, miles, sort) => ({ id, name, category: "", interval_miles: miles,
  interval_months: null, lead_miles: null, lead_days: null, est_hours: 1, applies_to: null,
  active: true, sort_order: sort });

const rows = {
  tw_vehicles: [veh("v873", "DT-873")],
  tw_work_orders: [wo("w1", "WO-26-0201", "open"), wo("w2", "WO-26-0202", "cancelled")],
  tw_work_order_crew: [], tw_photos: [], tw_slips: [], tw_defects: [],
  tw_pm_programs: [prog("svc", "15K service", 15000, 10)],
  tw_pm_due: [{ vehicle_id: "v873", truck: "DT-873", division: "DT", program_id: "svc",
    program: "15K service", category: "", interval_miles: 15000, interval_months: null, est_hours: 1,
    lead_miles: 500, lead_days: 30, last_date: "2026-10-01", last_odometer: 370000, last_by: "Sam",
    last_engine_hours: null, current_odometer: 384700, odometer_date: TODAY, due_at_odometer: 385000,
    miles_remaining: 300, due_date: null, days_remaining: null, level: "soon" }],
  tw_pm_completions: [{ id: "c1", vehicle_id: "v873", program_id: "svc", done_date: TODAY,
    done_odometer: 370000, done_by: "Sam Testmechanic", hours: 4, engine_hours: null, note: null,
    created_at: TODAY }],
  tw_odometer_log: [{ id: "o1", vehicle_id: "v873", reading_date: TODAY, odometer: 384700, source: "motive" }],
  tw_mechanics: [{ id: MECH.id, name: MECH.name, email: MECH.email, active: true, pin_set: true }],
  tw_parts: [], tw_parts_reorder: [], tw_part_txns: [], tw_vendors: [], tw_cost_codes: [],
  tw_shifts: [], tw_shift_days: [], tw_on_clock: [], tw_timecard_days: [],
  tw_time_entries: [], tw_hours: [], tw_work_log: [], tw_timecard_approvals: [], tw_defects_open: [],
  tw_tire_alerts: [], tw_tires_due_out: [], tw_part_requests: [], tw_time_entry_parts: [], tw_settings: [],
};

try {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) {
  console.log(`SKIPPED — nothing serving ${URL_} (${e.message}).`);
  process.exit(3);
}

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ ...devices["iPad (gen 7)"] });
await ctx.addInitScript(new Function(`localStorage.setItem("tirewear:who", ${JSON.stringify(MECH.email)});`));
const { writes } = await fakeRest(ctx, { rows });

const uploads = [];
await ctx.route("**/storage/v1/object/shop-photos/**", async (route) => {
  uploads.push(new URL(route.request().url()).pathname.split("/object/shop-photos/")[1]);
  await route.fulfill({ status: 200, contentType: "application/json", body: '{"Key":"x","Id":"1"}' });
});
await ctx.route("**/storage/v1/object/sign/**", async (route) => {
  const req = route.request();
  if (req.method() === "POST") {
    const b = JSON.parse(req.postData() || "{}");
    return route.fulfill({ status: 200, contentType: "application/json",
      body: JSON.stringify((b.paths || []).map((p) => ({ path: p, error: null,
        signedURL: `/object/sign/shop-photos/${p}?token=t` }))) });
  }
  return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
});

const page = await ctx.newPage();
const crashes = [];
page.on("pageerror", (e) => crashes.push(String(e)));
const btn = (name) => page.getByRole("button", { name, exact: true });
const body = async () => (await page.locator("body").innerText()).replace(/[ \t]+/g, " ");
const photoPosts = () => writes.filter((w) => w.table === "tw_photos" && w.method === "POST")
  .flatMap((w) => [].concat(w.body));

await page.goto(URL_, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
const nav = async (name) => {
  if (!(await btn(name).first().isVisible().catch(() => false))) {
    await page.getByRole("button", { name: /^More/ }).first().click().catch(() => {});
    await page.waitForTimeout(300);
  }
  await btn(name).first().click();
  await page.waitForTimeout(1200);
};
/* A real picture, so the shrink on the device has something to decode. */
const image = await page.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = 2400; c.height = 1800;
  const g = c.getContext("2d"); g.fillStyle = "#ddd"; g.fillRect(0, 0, 2400, 1800);
  g.fillStyle = "#000"; g.font = "160px sans-serif"; g.fillText("K37-1021", 300, 900);
  const b = await new Promise((r) => c.toBlob(r, "image/png"));
  return Array.from(new Uint8Array(await b.arrayBuffer()));
});
const shoot = async () => {
  await page.getByLabel("Camera").last()
    .setInputFiles({ name: "part.png", mimeType: "image/png", buffer: Buffer.from(image) });
  await page.waitForTimeout(1200);
};

console.log("── a work order ──");
await nav("Work orders");
await page.locator("select").filter({ hasText: "Everything" }).first().selectOption("all");
await page.waitForTimeout(800);
await btn("WO-26-0201").first().click();
await page.waitForTimeout(1200);
let t = await body();
ok("the order has a Photos section, empty", /PHOTOS|Photos/.test(t) && /No photos yet/.test(t));
await btn("ADD A PHOTO").click();
await page.waitForTimeout(400);
ok("it opens the back camera", (await page.locator('input[type=file][capture="environment"]').count()) >= 1);
await shoot();
ok("the photo shows before it is saved", (await page.getByAltText("The photo").count()) === 1);
await page.getByPlaceholder(/part number off the tag/).fill("K37-1021 oil filter, came off the left side");
await btn("SAVE PHOTO").click();
await page.waitForTimeout(1500);
let p = photoPosts();
ok("the photo is stored in the order's folder", uploads.length === 1 && /^wo\/WO-26-0201\/.+\.jpg$/.test(uploads[0]), uploads[0]);
ok("…and recorded on the order, with what it is and who took it",
  p.length === 1 && p[0].work_order === "WO-26-0201" && p[0].caption === "K37-1021 oil filter, came off the left side"
  && p[0].who === MECH.email && p[0].unit_number === "DT-873" && p[0].photo_path === uploads[0] && !p[0].pm_completion_id,
  JSON.stringify(p[0]));
t = await body();
ok("it shows on the page with its caption", /Photos · 1/i.test(t) && /K37-1021 oil filter/.test(t));
ok("…as a picture you can open", (await page.getByRole("button", { name: "Photo: K37-1021 oil filter, came off the left side" }).count()) === 1);
await btn("Remove").click();
await btn("Remove it").click();
await page.waitForTimeout(1000);
ok("Remove takes it off", writes.some((w) => w.table === "tw_photos" && w.method === "DELETE"));
const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
ok("no sideways scroll on an iPad", wide <= 1, `${wide}px`);

await btn("← ALL WORK ORDERS").click();
await page.waitForTimeout(800);
await btn("WO-26-0202").first().click();
await page.waitForTimeout(1200);
ok("a cancelled order takes no photos", (await btn("ADD A PHOTO").count()) === 0);

console.log("\n── a PM, recorded with a photo ──");
await nav("PM");
await page.locator("tbody tr").filter({ hasText: "DT-873" }).first().getByRole("button", { name: "Record" }).click();
await page.waitForTimeout(800);
await btn("ADD A PHOTO").click();
await page.waitForTimeout(400);
await shoot();
await page.getByPlaceholder(/part number off the tag/).fill("Fuel filter FF5052");
await btn("ADD TO THE PM").click();
await page.waitForTimeout(500);
ok("the photo waits in the dialog", (await page.getByRole("button", { name: "Photo: Fuel filter FF5052" }).count()) === 1
  && photoPosts().length === 1);
await page.getByRole("button", { name: /^Record (\d services|service)$/ }).click();
await page.waitForTimeout(2000);
const pm = writes.filter((w) => w.table === "tw_pm_completions" && w.method === "POST").flatMap((w) => [].concat(w.body));
p = photoPosts();
const newId = rows.tw_pm_completions.find((r) => r.vehicle_id === "v873" && r.id !== "c1")?.id;
ok("the PM is recorded", pm.length === 1 && pm[0].program_id === "svc");
ok("…and then the photo, on that PM", p.length === 2 && p[1].pm_completion_id === newId && !p[1].work_order
  && p[1].caption === "Fuel filter FF5052", JSON.stringify(p[1]));
ok("…in the truck's PM folder", /^pm\/DT-873\//.test(uploads.at(-1) || ""), uploads.at(-1));

console.log("\n── a PM already in the history ──");
await btn("History").first().click();
await page.waitForTimeout(1500);
const row = page.locator("tbody tr").filter({ hasText: "Sam Testmechanic" }).first();
await row.getByRole("button", { name: "+ Photo" }).click();
await page.waitForTimeout(400);
await shoot();
await btn("SAVE PHOTO").click();
await page.waitForTimeout(1500);
p = photoPosts();
ok("a photo added from the history goes on that service", p.length === 3 && p[2].pm_completion_id === "c1", JSON.stringify(p[2]));
ok("…and shows in its row", (await row.getByRole("button", { name: /^Photo:/ }).count()) === 1);

ok("no crashes", crashes.length === 0, crashes.join(" | "));
await browser.close();
console.log(bad ? `\n${bad} failed` : "\nall good");
process.exit(bad ? 1 : 0);
