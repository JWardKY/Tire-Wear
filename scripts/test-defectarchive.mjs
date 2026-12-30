/* Defects → Waiting on Motive: a repair that has waited more than 30
   days on Motive is archived — off the list and out of its counts, kept
   in a closed "Archived" section at the bottom, still reopenable.

   Run the built app first (see test-ipad.mjs), then:
     node scripts/test-defectarchive.mjs            # --shots to save pictures */
const { chromium, devices } = await import("playwright-core");
const { fakeRest, CHROME } = await import("./_fakerest.mjs");
const { openPage } = await import("./_nav.mjs");

const URL_ = process.env.APP_URL || "http://localhost:4173/";
const SHOTS = process.argv.includes("--shots")
  ? process.argv[process.argv.indexOf("--shots") + 1] || "." : null;

let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
const V = "v881";
const defect = (id, unit, category, days, state = "repaired") => ({
  id, vehicle_id: V, unit_number: unit, state, safety: "safe", category,
  note: `${category} fault`, driver: "Test Driver", source: "motive", defect_key: `k${id}`,
  first_reported: ago(days + 2), last_reported: ago(days + 2), report_count: 1, priority: "",
  work_order: "", claimed_by: null, claimed_at: null,
  repaired_by: state === "repaired" ? "Test Mechanic" : null,
  repaired_at: state === "repaired" ? ago(days) : null,
  repair_note: state === "repaired" ? "Fixed" : null, repair_hours: 1, closed_at: null,
  location: null, severity: "minor", created_at: ago(days + 2), created_by: null,
  updated_at: ago(days),
});

const rows = {
  tw_vehicles: [{ id: V, number: "DT-881", make: "Mack", model: "Granite", model_year: 2019,
    division: "DT", axle_config: "dump12", motive_vehicle_id: "mv1", active: true,
    notes: null, created_at: "2026-01-01", updated_at: "2026-01-01" }],
  tw_defects: [
    defect("a", "DT-881", "Lights", 3),
    defect("b", "DT-882", "Mirrors", 30),       // 30 days exactly: still on the list
    defect("c", "DT-883", "Engine", 45),        // archived
    defect("d", "DT-889", "Brakes", 103),       // archived
    defect("e", "DT-890", "Horn", 5, "open"),
  ],
};

const browser = await chromium.launch(CHROME);
for (const [name, opts] of [["desktop", { viewport: { width: 1280, height: 900 } }],
                            ["iphone", devices["iPhone 13"]]]) {
  console.log(`── ${name} ──`);
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript(() => localStorage.setItem("tirewear:who", "tester@theallen.com"));
  await fakeRest(ctx, { rows });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL_, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);

  if (name === "desktop") {
    await openPage(page, "Dashboard");
    await page.waitForTimeout(800);
    const card = await page.getByRole("button", { name: /Waiting on Motive/ }).first().innerText().catch(() => "");
    ok("dashboard card counts 2, not 4", /\b2\b/.test(card) && !/\b4\b/.test(card), card.replace(/\s+/g, " "));
  }

  if (name === "iphone") {
    await page.getByRole("navigation", { name: "Phone menu" })
      .getByRole("button", { name: "Defects", exact: true }).click();
    await page.waitForTimeout(800);
    await page.getByRole("button", { name: /Waiting on Motive/ }).first().click();
  } else {
    await openPage(page, "Defects", "Waiting on Motive");
  }
  await page.waitForTimeout(800);
  const body = await page.locator("main, body").first().innerText();
  ok("header counts the 2 still waiting", /2 repaired — waiting to be closed in Motive/.test(body));
  ok("the two recent repairs are listed", body.includes("DT-881") && body.includes("DT-882"));
  ok("the old ones are off the list", !body.includes("DT-883") && !body.includes("DT-889"));
  ok("the summary does not count them", !/oldest (45|103) days/.test(body), body.match(/oldest \d+ days?/)?.[0]);
  const arch = page.locator("[data-archived] button");
  ok("an Archived section says how many", /Archived — 2 waited over 30 days/.test(await arch.innerText()));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/archive-${name}-closed.png`, fullPage: true });

  await arch.click();
  await page.waitForTimeout(400);
  const open = await page.locator("[data-archived]").innerText();
  ok("opening it shows the archived repairs", open.includes("DT-883") && open.includes("DT-889"));
  const reopen = await page.locator("[data-archived]").getByRole("button", { name: /reopen/i }).count();
  ok("they can still be reopened", reopen === 2, `${reopen} reopen buttons`);
  if (SHOTS) {
    await page.locator("[data-archived]").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/archive-${name}-open.png`, fullPage: true });
  }
  ok("no page errors", !errors.length, errors.join("; "));
  await ctx.close();
}
await browser.close();
console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
