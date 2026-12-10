/* Tires → Pulled tires, in a real browser: why tires came off.
   ─────────────────────────────────────────────────────────────────
   scripts/test-pullreport.mjs holds the arithmetic. This holds what
   only the page shows: the tab is there, only pulled tires are on it,
   the reasons are counted, tapping a reason narrows the list, the
   fleet switch narrows it, the CSV carries it, and nothing is written.

   Run the built app first:
     VITE_SUPABASE_URL=https://example.supabase.co \
     VITE_SUPABASE_ANON_KEY=placeholder npm run build
     npx vite preview --port 4173 &
     node scripts/test-pulledboard.mjs
*/
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { fakeRest, CHROME } from "./_fakerest.mjs";

const URL_ = process.env.APP_URL || "http://localhost:4173/";

let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const V = "v1", V2 = "v2";
const tire = (id, veh, pos, brand, off, reason, o = {}) => ({
  id, vehicle_id: veh, position: pos, brand, model: null, size: "11R24.5",
  tire_type: "virgin", retread_count: null, wheel_material: null, casing_id: null,
  mounted_date: "2026-01-01", mounted_odometer: 1000, mounted_depth: 28, cost: 480,
  removed_date: off, removed_odometer: off ? 31000 : null, removed_reason: reason,
  notes: null, created_by: null, created_at: "2026-01-01", ...o });

const tires = [
  tire("t1", V, "3RO", "ALPHA", "2026-10-01", "Worn out"),
  tire("t2", V, "3RI", "ALPHA", "2026-10-02", "Worn out"),
  tire("t3", V, "4RO", "BRAVO", "2026-11-05", "Tire blew", { notes: "Blew on I-64" }),
  tire("t4", V, "1L", "BRAVO", "2026-11-20", "Sidewall damage"),
  tire("t5", V2, "1R", "CHARLIE", "2026-09-15", "Road hazard"),
  tire("t6", V, "4LO", "ALPHA", "2026-08-01", null),
  /* Still on the truck: never on this report. */
  tire("t7", V, "4LI", "STILLON", null, null),
];
/* Last tread on the blowout is 16/32: half its usable tread (28 down to
   4) left, so $240 of a $480 tire thrown away. */
const wear = [
  { tire_id: "t3", vehicle_id: V, position: "4RO", last_depth: 16, miles_run: 30000,
    worn_32nds: 12, miles_per_32nd: 2500, miles_per_mil: null },
];

const rows = {
  tw_vehicles: [
    { id: V, number: "DT-900", make: "Kenworth", model: "T880", model_year: 2024,
      division: "DT", axle_config: "dump12", motive_vehicle_id: null, active: true,
      notes: null, created_at: "2026-01-01", updated_at: "2026-01-01" },
    { id: V2, number: "LT-50", make: "Ford", model: "F-550", model_year: 2024,
      division: "LT", axle_config: "tandem10", motive_vehicle_id: null, active: true,
      notes: null, created_at: "2026-01-01", updated_at: "2026-01-01" },
  ],
  tw_tires: tires, tw_tire_wear: wear, tw_tread_readings: [], tw_odometer_log: [],
  tw_tire_brands: [], tw_mechanics: [], tw_work_log: [],
  tw_settings: [{ id: true, pull_steer_32nds: 6, pull_other_32nds: 4,
    default_new_depth: 28, dual_match_32nds: 4, alert_emails: [],
    updated_at: "2026-01-01" }],
};

try {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) {
  console.log(`SKIPPED — nothing serving ${URL_} (${e.message}).`);
  process.exit(3);
}

const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1600 }, acceptDownloads: true });
await ctx.addInitScript(() => localStorage.setItem("tirewear:who", "tester@theallen.com"));
const { writes } = await fakeRest(ctx, { rows });

const page = await ctx.newPage();
const crashes = [], rest400 = [];
page.on("pageerror", (e) => crashes.push(String(e)));
page.on("response", (r) => {
  if (r.url().includes("/rest/v1/") && r.status() === 400) rest400.push(r.url());
});

await page.goto(URL_, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
await page.getByRole("button", { name: "Tires", exact: true }).first().click();
await page.waitForTimeout(1800);
await page.getByRole("button", { name: "Pulled tires", exact: true }).first().click();
await page.waitForTimeout(1500);

const report = page.locator("#pulled-tires");
let t = await report.innerText();
console.log("── the report ──");
ok("the Pulled tires tab opens the report", /Why tires came off/i.test(t), t.slice(0, 200));
ok("no rejected reads", rest400.length === 0, rest400.join(" "));
ok("six tires pulled", /TIRES PULLED\s*6/i.test(t), t.slice(0, 600));
ok("three early failures, half of them", /EARLY FAILURES\s*3\s*50%/i.test(t));
ok("the blank reason is counted", /NO REASON WRITTEN\s*1/i.test(t));
ok("the blowout's lost tread is money", /\$240/.test(t));
ok("a tire still on the truck is not here", !/STILLON/.test(t));
ok("each reason is listed",
  ["Worn out", "Tire blew", "Sidewall damage", "Road hazard", "Not recorded"].every((r) => t.includes(r)));
ok("the driver's note carries", /Blew on I-64/.test(t));

console.log("\n── narrowing ──");
await report.getByRole("button", { name: "Tire blew", exact: true }).click();
await page.waitForTimeout(400);
t = await report.innerText();
ok("tapping a reason narrows the list", /Every tire pulled — Tire blew \(1\)/i.test(t), t.slice(-900));
await report.getByRole("button", { name: "Show every reason", exact: true }).click();
await page.waitForTimeout(300);

await report.getByRole("button", { name: "Light trucks", exact: true }).click();
await page.waitForTimeout(400);
t = await report.innerText();
ok("the fleet switch narrows it to that fleet", /TIRES PULLED\s*1/i.test(t) && /CHARLIE/.test(t) && !/ALPHA/.test(t));
await report.getByRole("button", { name: "All fleets", exact: true }).click();
await page.waitForTimeout(300);

await page.locator('#pulled-tires input[type="date"]').first().fill("2026-11-01");
await page.waitForTimeout(500);
t = await report.innerText();
ok("a date range narrows it", /TIRES PULLED\s*2/i.test(t), t.slice(0, 400));

console.log("\n── the CSV ──");
const [dl] = await Promise.all([
  page.waitForEvent("download", { timeout: 15000 }),
  report.getByRole("button", { name: "CSV", exact: true }).click(),
]);
const csv = readFileSync(await dl.path(), "utf8");
ok("the CSV is named for the range", /^pulled-tires_2026-11-01\.csv$/.test(dl.suggestedFilename()),
  dl.suggestedFilename());
ok("…and holds the tires in it", /Tire blew/.test(csv) && /Sidewall damage/.test(csv) && !/Worn out,/.test(csv),
  csv);

ok("nothing was written", writes.length === 0, JSON.stringify(writes.slice(0, 2)));
console.log("\npage errors:", crashes.length ? crashes : "none");
bad += crashes.length;
await browser.close();
console.log(bad ? `\n${bad} check(s) FAILED` : "\nall checks passed");
process.exit(bad ? 1 : 0);
