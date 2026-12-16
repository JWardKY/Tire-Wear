/* Tires → Fleet: a truck gets the whole page.
   ─────────────────────────────────────────────────────────────────
   On an iPad the list of trucks down the left took a third of the
   screen and squeezed the wheel diagram off the right edge. Now:
   - with no truck open, the list and "Pick a truck" are there as before
   - tap a truck and the list goes: the truck has the full width, with
     a big ALL TRUCKS button at the top
   - ALL TRUCKS brings the list back, scrolled to the truck you were on
   - on a phone, picking from the drop-down does the same
   Nothing is written.

   Run the built app first:
     VITE_SUPABASE_URL=https://example.supabase.co \
     VITE_SUPABASE_ANON_KEY=placeholder npm run build
     npx vite preview --port 4173 &
     node scripts/test-fleetboard.mjs
*/
import { chromium } from "playwright-core";
import { fakeRest, CHROME } from "./_fakerest.mjs";

const URL_ = process.env.APP_URL || "http://localhost:4173/";
let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

/* Forty trucks, so the list has to scroll to reach the far end. */
const trucks = Array.from({ length: 40 }, (_, i) => ({
  id: `v${i}`, number: `DT-${900 + i}`, make: "Kenworth", model: "T880", model_year: 2025,
  division: "DT", axle_config: "dump12", motive_vehicle_id: null, active: true, notes: null,
  created_at: "2026-01-01", updated_at: "2026-01-01",
}));
const rows = {
  tw_vehicles: trucks, tw_tires: [], tw_tread_readings: [], tw_tire_wear: [],
  tw_odometer_log: [], tw_tire_brands: [{ id: "b1", name: "Maxam", sort_order: 1, active: true }],
  tw_settings: [{ id: true, pull_steer_32nds: 6, pull_other_32nds: 4, default_new_depth: 28,
    dual_match_32nds: 4, alert_emails: [], updated_at: "2026-01-01" }],
  tw_mechanics: [], tw_work_log: [],
};

try {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) {
  console.log(`SKIPPED — nothing serving ${URL_} (${e.message}).`);
  process.exit(3);
}

const browser = await chromium.launch({ executablePath: CHROME });
const crashes = [];
async function open(viewport, touch) {
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: viewport.width < 640 });
  await ctx.addInitScript(() => {
    localStorage.setItem("tirewear:who", "pat.mechanic@theallen.com");
  });
  const { writes } = await fakeRest(ctx, { rows });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => crashes.push(String(e)));
  await page.goto(URL_, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);
  return { ctx, page, writes };
}
const search = (page) => page.getByPlaceholder("Find a truck number");
const back = (page) => page.getByRole("button", { name: /ALL TRUCKS/ });

for (const [label, viewport] of [["iPad standing up", { width: 820, height: 1180 }],
  ["computer", { width: 1400, height: 900 }]]) {
  console.log(`\n── ${label} ──`);
  const { ctx, page, writes } = await open(viewport, label.startsWith("iPad"));
  await page.getByRole("button", { name: "Tires", exact: true }).first().click();
  await page.waitForTimeout(1500);

  ok("the list is there", await search(page).isVisible());
  ok("…with Pick a truck beside it", await page.getByText("Pick a truck to get started").isVisible());
  ok("…and no ALL TRUCKS button yet", (await back(page).count()) === 0);

  const row = page.locator('[data-unit="DT-939"]');
  await row.scrollIntoViewIfNeeded();
  await row.click();
  await page.waitForTimeout(900);
  ok("opening a truck hides the list", !(await search(page).isVisible())
    && (await page.locator("[data-unit]").count()) === 0);
  ok("…the truck is open", /DT-939/.test(await page.locator("main").innerText()));
  ok("…with a big ALL TRUCKS button", await back(page).isVisible()
    && (await back(page).boundingBox()).height >= 44);
  const main = await page.locator("main").boundingBox();
  const btn = await back(page).boundingBox();
  const detail = await back(page).locator("xpath=../following-sibling::*[1]").boundingBox();
  ok("…and the truck has the whole width", detail && detail.width > main.width - 80,
    JSON.stringify({ detail: detail?.width, main: main.width }));
  ok("…starting at the left edge, not after a gap", detail && detail.x - main.x < 40 && btn.x - main.x < 40,
    JSON.stringify({ detail: detail?.x, main: main.x }));
  ok("…seen from the top of the page", (await page.evaluate(() => window.scrollY)) < 5);

  await back(page).click();
  await page.waitForTimeout(700);
  ok("ALL TRUCKS brings the list back", await search(page).isVisible());
  ok("…with the page at the top, search box in view",
    (await page.evaluate(() => window.scrollY)) < 5
      && (await search(page).boundingBox()).y > 0, await page.evaluate(() => window.scrollY));
  const list = await page.locator('[data-unit="DT-939"]').locator("xpath=..").boundingBox();
  const came = await page.locator('[data-unit="DT-939"]').boundingBox();
  ok("…scrolled to the truck you were on",
    came && list && came.y >= list.y - 3 && came.y + came.height <= list.y + list.height + 3,
    JSON.stringify({ row: came?.y, list: [list?.y, list && list.y + list.height] }));
  ok("…and on the screen, not below it", came && came.y + came.height <= viewport.height + 1,
    JSON.stringify({ bottom: came && came.y + came.height, screen: viewport.height }));
  ok("…and it is marked", /242, 247, 243|F2F7F3/i.test(
    await page.locator('[data-unit="DT-939"]').evaluate((e) => getComputedStyle(e).backgroundColor + e.style.background)));

  await page.locator('[data-unit="DT-903"]').click();
  await page.waitForTimeout(700);
  ok("another truck opens the same way", /DT-903/.test(await page.locator("main").innerText())
    && !(await search(page).isVisible()));
  ok("nothing was written", !writes.some((w) => w.method !== "GET"));
  await ctx.close();
}

console.log("\n── phone ──");
{
  const { ctx, page } = await open({ width: 390, height: 844 }, true);
  await page.getByRole("navigation", { name: "Phone menu" }).getByRole("button", { name: "More", exact: true }).click();
  await page.waitForTimeout(500);
  await page.getByRole("dialog", { name: "All pages" }).getByRole("button", { name: /^Tires/ }).click();
  await page.waitForTimeout(1500);
  const pick = page.locator("main select").filter({ hasText: "Choose a truck" });
  ok("the drop-down is there", await pick.isVisible());
  await pick.selectOption("DT-910");
  await page.waitForTimeout(800);
  ok("picking a truck opens it, full width", /DT-910/.test(await page.locator("main").innerText())
    && !(await pick.isVisible()) && await back(page).isVisible());
  await back(page).click();
  await page.waitForTimeout(500);
  ok("ALL TRUCKS brings the drop-down back", await pick.isVisible());
  await ctx.close();
}

ok("no crashes", crashes.length === 0, crashes.join(" | "));
await browser.close();
console.log(bad ? `\n${bad} check(s) FAILED` : "\nall checks passed");
process.exit(bad ? 1 : 0);
