/* The driver's DVIR photo, in a real browser at iPad size.
   ─────────────────────────────────────────────────────────────────
   scripts/test-dvirphotos.mjs holds the copying. This drives the screens:
   a DVIR defect on the Defects board shows the driver's photo, with
   pre/post-trip, the odometer and the driver on its line; tapping the
   photo opens it full size; a work order raised from that defect shows
   the driver's write-up and photo; a defect with no photo shows none.

   Storage is faked: the sign request and the photo itself.

   Run the built app first:
     VITE_SUPABASE_URL=https://example.supabase.co \
     VITE_SUPABASE_ANON_KEY=placeholder npm run build
     npx vite preview --port 4173 &
     node scripts/test-dvirboard.mjs
*/
import { chromium, devices } from "playwright-core";
import { fakeRest, CHROME } from "./_fakerest.mjs";

const URL_ = process.env.APP_URL || "http://localhost:4173/";
let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const WHO = "pat.testmechanic@theallen.com";
const KEY = "motive:2571510687:6226421447";
const defect = (over) => ({
  id: "d1", defect_key: KEY, vehicle_id: "v1813", unit_number: "DT-1813", category: "Other",
  note: "Flat tire right outside rear front axle", driver: "Pat Testdriver",
  location: "I 75, Lexington, KY, US", severity: "minor", safety: "safe",
  first_reported: "2026-11-06", last_reported: "2026-11-06", report_count: 1, source: "motive",
  state: "open", claimed_by: null, claimed_at: null, priority: null, work_order: "WO-26-0172",
  repaired_by: null, repaired_at: null, repair_note: null, repair_hours: null,
  created_by: "motive-sync", created_at: "2026-11-07T05:01:03Z", updated_at: "2026-11-07T05:01:03Z",
  closed_at: null, photo_path: "DT-1813/2571510687-6226421447.jpg", odometer: 3696,
  inspection_type: "post_trip", photo_checked_at: "2026-12-05T01:17:00Z", photo_attempts: 0, ...over,
});
const rows = {
  tw_vehicles: [{ id: "v1813", number: "DT-1813", make: "Kenworth", model: "T880", model_year: "2027",
    division: "DT", axle_config: "dump12", motive_vehicle_id: 6872410, motive_asset_id: null,
    active: true, notes: null, created_at: "2026-01-01", updated_at: "2026-01-01" }],
  tw_defects: [
    defect({}),
    defect({ id: "d2", defect_key: "motive:1:2", category: "Mirrors", note: "Cracked mirror",
      photo_path: null, work_order: null, first_reported: "2026-11-05" }),
  ],
  tw_defect_dvirs: [],
  tw_work_orders: [{ id: "w1", wo_number: "WO-26-0172", kind: "defect", source_key: KEY,
    vehicle_id: "v1813", unit_number: "DT-1813", title: "Other", detail: "Flat tire right outside rear front axle",
    priority: "normal", state: "open", assigned_to: null, assigned_name: null, assigned_at: null,
    started_at: null, completed_at: null, completed_by: null, completion_note: null, created_by: "Sam",
    created_at: "2026-11-13T15:15:58Z", updated_at: "2026-11-13T15:15:58Z", hold_reason: null, hold_since: null }],
  tw_work_order_crew: [], tw_mechanics: [], tw_slips: [],
  tw_parts: [], tw_part_txns: [], tw_parts_reorder: [], tw_vendors: [],
  tw_time_entries: [], tw_hours: [], tw_work_log: [], tw_defects_open: [],
  tw_shifts: [], tw_shift_days: [], tw_on_clock: [], tw_timecard_days: [], tw_cost_codes: [],
  tw_pm_programs: [], tw_pm_due: [], tw_tire_alerts: [], tw_tires_due_out: [],
  tw_part_requests: [], tw_time_entry_parts: [], tw_timecard_approvals: [], tw_settings: [],
};

try {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) {
  console.log(`SKIPPED — nothing serving ${URL_} (${e.message}).`);
  process.exit(3);
}

/* A real picture, so the thumbnail has something to draw. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ ...devices["iPad (gen 7)"] });
await ctx.addInitScript(new Function(`localStorage.setItem("tirewear:who", ${JSON.stringify(WHO)});`));
await fakeRest(ctx, { rows });

const signed = [];
const served = [];
await ctx.route("**/storage/v1/object/sign/**", async (route) => {
  const req = route.request();
  if (req.method() === "POST") {
    const b = JSON.parse(req.postData() || "{}");
    signed.push(...(b.paths || []));
    return route.fulfill({ status: 200, contentType: "application/json",
      body: JSON.stringify((b.paths || []).map((p) => ({ path: p, error: null,
        signedURL: `/object/sign/dvir-photos/${p}?token=t` }))) });
  }
  served.push(req.url());
  return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
});

const page = await ctx.newPage();
const crashes = [];
page.on("pageerror", (e) => crashes.push(String(e)));
const btn = (name) => page.getByRole("button", { name, exact: true });
const body = async () => (await page.locator("body").innerText()).replace(/[ \t]+/g, " ");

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

console.log("── the Defects board ──");
await nav("Defects");
const thumb = page.getByRole("button", { name: "Photo: DT-1813 — Other" });
ok("the flat tire shows the driver's photo", (await thumb.count()) === 1);
ok("…only the photo it has is asked for", signed.length === 1 && signed[0] === "DT-1813/2571510687-6226421447.jpg",
  JSON.stringify(signed));
ok("…and the picture loads", await thumb.locator("img").evaluate((i) => i.complete && i.naturalWidth > 0));
ok("a defect with no photo shows none", (await page.getByRole("button", { name: "Photo: DT-1813 — Mirrors" }).count()) === 0);
let t = await body();
ok("its line says post-trip, the odometer and the driver", /post-trip · 3,696 mi · Pat Testdriver/.test(t),
  (t.match(/reported[^\n]*/g) || []).join(" | "));
await thumb.click();
await page.waitForTimeout(400);
t = await body();
ok("tapping it opens it full size", /Driver's photo/.test(t) && (await page.locator("img").count()) >= 2);
ok("…with a link to open it on its own", (await page.getByRole("link", { name: "Open full size" }).count()) === 1);
await page.mouse.click(5, 5);
await page.waitForTimeout(300);
const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
ok("no sideways scroll on an iPad", wide <= 1, `${wide}px`);

console.log("\n── the work order raised from it ──");
await nav("Work orders");
await btn("WO-26-0172").first().click();
await page.waitForTimeout(1500);
t = await body();
ok("the order shows the driver's DVIR", /FROM THE DRIVER'S DVIR|From the driver's DVIR/i.test(t));
ok("…what the driver wrote and when", /Flat tire right outside rear front axle/.test(t) && /post-trip · 3,696 mi · Pat Testdriver/.test(t));
ok("…and the photo", (await page.getByRole("button", { name: "Photo: DT-1813 — Other" }).count()) === 1);

ok("no crashes", crashes.length === 0, crashes.join(" | "));
await browser.close();
console.log(bad ? `\n${bad} failed` : "\nall good");
process.exit(bad ? 1 : 0);
