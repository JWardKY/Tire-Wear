/* Opening a page the way somebody does: the tab across the top, then the
   page in the left menu (or the strip across the top on a narrow screen),
   then its sub-page. One place, so a browser test does not carry its own
   idea of where a page lives.

     await openPage(page, "Now")
     await openPage(page, "Defects", "Waiting on Motive")
     await openPage(page, "Inventory", "Vendors")   // the Parts tab
     await openPage(page, "Help")                   // the ? by the account */

const TAB_OF = {
  Dashboard: "Shop", Now: "Shop", Defects: "Shop", "Work orders": "Shop", PM: "Shop",
  "Truck file": "Shop",
  Tires: "Tires", Inventory: "Parts", Parts: "Parts", Timecard: "Timecard",
  Supervisor: "Supervisor",
};

export async function openPage(page, section, sub, { wait = 700 } = {}) {
  if (section === "Help") {
    await page.getByRole("button", { name: "Help", exact: true }).first().click();
    await page.waitForTimeout(wait);
    return;
  }
  const tab = TAB_OF[section];
  if (!tab) throw new Error(`openPage: no top tab for "${section}"`);
  await page.getByRole("navigation", { name: "Sections" })
    .getByRole("button", { name: tab, exact: true }).click();
  await page.waitForTimeout(wait);
  /* The left menu, or the strip that replaces it below 900px. */
  const menu = page.locator(`[aria-label="${tab} pages"]:visible`).first();
  if (tab === "Shop" && section !== "Dashboard") {
    await menu.getByRole("button", { name: section, exact: true }).first().click();
    await page.waitForTimeout(wait);
  }
  if (sub) {
    /* .last(): "Work orders" is both the page and its first sub-page,
       and the sub-page is listed under it. */
    await menu.getByRole("button", { name: sub, exact: true }).last().click();
    await page.waitForTimeout(wait);
  }
}
