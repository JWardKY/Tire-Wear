/* Tires → Tread readings, in a real browser: when each truck's tires
   were last read. scripts/test-readreport.mjs holds the arithmetic; this
   holds what only the page shows — the tab is there, newest first, the
   counts filter the list, a truck opens to every check on it, and
   nothing is written. Desktop, iPad and iPhone.

   Run the built app first (see test-pulledboard.mjs), then:
     node scripts/test-readsboard.mjs            # --shots DIR to save pictures */
import { chromium, devices } from "playwright-core";
import { fakeRest, CHROME } from "./_fakerest.mjs";

const URL_ = process.env.APP_URL || "http://localhost:4173/";
const SHOTS = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] || "." : null;

let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const isoOf = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York",
  year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const ago = (n) => isoOf(new Date(Date.now() - n * 86400000));

const veh = (id, number, division = "DT") => ({ id, number, make: "Mack", model: "Granite", model_year: 2020,
  division, axle_config: "dump12", motive_vehicle_id: null, active: true, notes: null,
  created_at: "2026-01-01", updated_at: "2026-01-01" });
const tire = (id, vehicle_id, position, o = {}) => ({ id, vehicle_id, position, brand: "ALPHA", model: null,
  size: "11R24.5", tire_type: "virgin", retread_count: null, wheel_material: null, casing_id: null,
  mounted_date: "2026-01-01", mounted_odometer: 1000, mounted_depth: 28, cost: 480,
  removed_date: null, removed_odometer: null, removed_reason: null, notes: null, created_by: null,
  created_at: "2026-01-01", ...o });
let n = 0;
const read = (tire_id, days, depth, odometer, recorded_by = null) => ({ id: `r${++n}`, tire_id,
  reading_date: ago(days), odometer, depth_32nds: depth, recorded_by, created_at: ago(days) });

const POS = ["1L", "1R", "3LO", "3LI", "3RO", "3RI"];
const tires = [];
for (const [v, num] of [["v1", "DT-901"], ["v2", "DT-902"], ["v3", "DT-903"], ["v4", "DT-904"], ["v5", "DT-905"]])
  POS.forEach((p) => tires.push(tire(`${v}-${p}`, v, p)));
const readings = [
  ...POS.map((p, i) => read(`v1-${p}`, 2, 20 - i, 50000, "pat_doe@theallen.com")),     // DT-901: 2 days, all 6
  ...POS.map((p, i) => read(`v1-${p}`, 40, 23 - i, 46000, "sam_roe@theallen.com")),    // …and an older check
  ...POS.slice(0, 4).map((p) => read(`v2-${p}`, 45, 14, 30000, "sam_roe@theallen.com")), // DT-902: 45 days, 4 of 6
  ...POS.map((p) => read(`v3-${p}`, 90, 11, 20000)),                                    // DT-903: 90 days, no reader
  read("v4-1L", 10, 6, 9000, "pat_doe@theallen.com"),                                   // DT-904: 10 days, 1 of 6
];                                                                                     // DT-905: never

const rows = {
  tw_vehicles: [veh("v1", "DT-901"), veh("v2", "DT-902"), veh("v3", "DT-903"), veh("v4", "DT-904"), veh("v5", "DT-905")],
  tw_tires: tires, tw_tread_readings: readings, tw_tire_wear: [], tw_odometer_log: [],
  tw_tire_brands: [], tw_tire_models: [], tw_mechanics: [], tw_work_log: [],
  tw_settings: [{ id: true, pull_steer_32nds: 6, pull_other_32nds: 4, default_new_depth: 28,
    dual_match_32nds: 4, alert_emails: [], updated_at: "2026-01-01" }],
};

try {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) {
  console.log(`SKIPPED — nothing serving ${URL_} (${e.message}).`);
  process.exit(3);
}

const browser = await chromium.launch({ executablePath: CHROME });
for (const [name, opts] of [["desktop", { viewport: { width: 1280, height: 900 } }],
                            ["ipad", { viewport: { width: 810, height: 1080 }, hasTouch: true }],
                            ["iphone", devices["iPhone 13"]]]) {
  console.log(`── ${name} ──`);
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript(() => localStorage.setItem("tirewear:who", "tester@theallen.com"));
  const { writes } = await fakeRest(ctx, { rows });
  const page = await ctx.newPage();
  const crashes = [];
  page.on("pageerror", (e) => crashes.push(String(e)));
  await page.goto(URL_, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);
  if (name === "iphone") {
    await page.getByRole("navigation", { name: "Phone menu" }).getByRole("button", { name: "More", exact: true }).click();
    await page.waitForTimeout(600);
    await page.getByRole("dialog", { name: "All pages" }).getByRole("button", { name: /^Tires/ }).click();
  } else {
    await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Tires", exact: true }).click();
  }
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Tread readings", exact: true }).first().click();
  await page.waitForTimeout(1000);

  const rep = page.locator("#tread-readings");
  const order = await rep.locator("[data-truck]").evaluateAll((els) => els.map((e) => e.dataset.truck));
  ok("the tab opens the report", /When tires were last read/.test(await rep.innerText()));
  ok("newest check first, never read last", order.join(",") === "DT-901,DT-904,DT-902,DT-903,DT-905", order.join(","));
  const line = async (v) => (await rep.locator(`[data-truck="${v}"] > button`).innerText()).replace(/\s+/g, " ");
  const l1 = await line("DT-901");
  ok("a line says when, how many and who", /2 days ago/.test(l1) && /6 of 6 tires read/.test(l1) && /Pat Doe/.test(l1), l1);
  ok("…and the lowest tread", /lowest 15\/32 at 3RI/.test(l1), l1);
  ok("a partial check says so", /4 of 6 tires read/.test(await line("DT-902")));
  ok("no reader recorded says so", /reader not recorded/.test(await line("DT-903")));
  ok("never read says so", /Never read/.test(await line("DT-905")));
  const count = async (b) => (await rep.locator(`[data-band="${b}"]`).innerText()).trim().split(/\s/)[0];
  ok("the counts: 2 fresh, 1 due, 1 late, 1 never",
    [await count("fresh"), await count("due"), await count("late"), await count("never")].join() === "2,1,1,1");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/reads-${name}.png`, fullPage: true });

  await rep.locator('[data-truck="DT-901"] > button').click();
  await page.waitForTimeout(300);
  const checks = await rep.locator('[data-truck="DT-901"] [data-check]').count();
  const open = await rep.locator('[data-truck="DT-901"]').innerText();
  ok("a truck opens to every check on it", checks === 2, `${checks} checks`);
  ok("…newest first, with each tire's depth and who", /latest/.test(open) && /1L\s*20/.test(open) && /Sam Roe/.test(open), open.slice(0, 300));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/reads-${name}-open.png`, fullPage: true });

  await rep.locator('[data-band="late"]').click();
  await page.waitForTimeout(300);
  const late = await rep.locator("[data-truck]").evaluateAll((els) => els.map((e) => e.dataset.truck));
  ok("tapping a count shows only those trucks", late.join() === "DT-903", late.join());
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok("nothing pushes the page sideways", wide <= 1, `${wide}px`);
  ok("nothing was written", !writes.some((w) => w.method !== "GET"));
  ok("no page errors", !crashes.length, crashes.join("; "));
  await ctx.close();
}
await browser.close();
console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
