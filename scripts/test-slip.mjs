/* A photographed slip, read and matched.
   ─────────────────────────────────────────────────────────────────
   The photo reader is the part that can be wrong, so these check the
   things that stand between a misread and a work order: the arithmetic
   that catches a misread price, the refusals that come back as a
   sentence, the part-number matching that has to call LF-3000 and
   LF3000 the same filter without calling two different parts the same,
   and what is left unticked for a person to decide.

   The reader is given a fake xAI, so this needs no API key, no
   database and no browser.
*/
import { tidy, checkImage, readSlip, SCHEMA } from "../netlify/functions/lib/slip.mjs";
import { normPn, matchVendor, matchPart, costDiffers, planSlip, whyNot, toApply } from "../src/slipMatch.js";

let bad = 0;
const ok = (l, v, got) => {
  if (!v) bad++;
  console.log(`  ${v ? "ok" : "!!"}  ${l}${!v && got !== undefined ? `\n        got: ${JSON.stringify(got)}` : ""}`);
};

const raw = (over = {}) => ({
  readable: true, problem: null, doc_type: "invoice", vendor_name: "NAPA Auto Parts",
  vendor_phone: null, doc_number: "4471-221", doc_date: "2026-12-03", reference: "WO-26-0112",
  subtotal: 61.97, tax: 3.72, total: 65.69,
  lines: [
    { part_number: "LF-3000", description: "Lube filter", qty: 2, unit_cost: 18.99, line_total: 37.98, is_core: false, unclear: null },
    { part_number: "BAT 31", description: "Battery", qty: 1, unit_cost: 23.99, line_total: 23.99, is_core: false, unclear: null },
  ],
  ...over,
});

console.log("what comes back from the photo:");
{
  const s = tidy(raw());
  ok("two lines", s.lines.length === 2);
  ok("no doubts on a slip that adds up", s.doubts.length === 0 && s.lines.every((l) => !l.doubts.length), s);
  ok("the date kept as a date", s.docDate === "2026-12-03");
  ok("money to the cent", s.lines[0].unitCost === 18.99 && s.total === 65.69);
}
{
  /* A 7 read as a 1: qty × price no longer equals the extended price. */
  const s = tidy(raw({ lines: [{ ...raw().lines[0], unit_cost: 18.39 }, raw().lines[1]] }));
  ok("a misread price is caught by the line's own arithmetic", s.lines[0].doubts.some((d) => /is not the/.test(d)), s.lines[0]);
}
{
  /* The same 7-for-1, in the extended price: the line and the subtotal
     both disagree with it. */
  const s = tidy(raw({ lines: [{ ...raw().lines[0], line_total: 31.98 }, raw().lines[1]] }));
  ok("a misread extended price is caught by the line", s.lines[0].doubts.length === 1, s.lines[0]);
  ok("…and by the subtotal", s.doubts.length === 1, s.doubts);
}
{
  const s = tidy(raw({ lines: [{ part_number: "X1", description: "Hose", qty: 4, unit_cost: null, line_total: 50, is_core: false, unclear: null }], subtotal: null }));
  ok("a price for one worked out from the extended price", s.lines[0].unitCost === 12.5, s.lines[0]);
}
{
  const s = tidy(raw({ lines: [{ part_number: null, description: "smudged", qty: null, unit_cost: null, line_total: null, is_core: false, unclear: "handwritten" }], subtotal: null }));
  ok("what could not be read is said", s.lines[0].doubts.length === 3, s.lines[0].doubts);
  ok("…and nothing is invented for it", s.lines[0].qty === null && s.lines[0].partNumber === null);
}
ok("a date that is not a date becomes none", tidy(raw({ doc_date: "12/3" })).docDate === null);
ok("a type it does not know becomes other", tidy(raw({ doc_type: "memo" })).docType === "other");
ok("a packing slip with no lines says so", tidy(raw({ lines: [] })).doubts.includes("No part lines were read"));

console.log("\nthe schema the reader is held to:");
ok("every property is required (structured outputs)", Object.keys(SCHEMA.properties).every((k) => SCHEMA.required.includes(k)));
const item = SCHEMA.properties.lines.items;
ok("every line property is required", Object.keys(item.properties).every((k) => item.required.includes(k)));
ok("no extra properties allowed", SCHEMA.additionalProperties === false && item.additionalProperties === false);

console.log("\nrefused before anything is spent:");
ok("no photo", !!checkImage({}));
ok("not an image", !!checkImage({ image: "AAAA", mediaType: "application/pdf" }));
ok("not base64", !!checkImage({ image: "<html>", mediaType: "image/jpeg" }));
ok("too large", !!checkImage({ image: "A".repeat(6_000_000), mediaType: "image/jpeg" }));
ok("a real one passes", checkImage({ image: "/9j/4AAQSkZJRg==", mediaType: "image/jpeg" }) === "");

console.log("\nthe reader, on a fake xAI:");
const fake = (json, status = 200) => {
  const calls = [];
  const post = async (url, body) => { calls.push({ url, body }); return { status, json }; };
  post.calls = calls;
  return post;
};
const said = (obj) => ({ status: "completed", model: "grok-4.7", usage: {},
  output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: JSON.stringify(obj) }] }] });
const img = { image: "/9j/4AAQSkZJRg==", mediaType: "image/jpeg" };
{
  const c = fake(said(raw()));
  const r = await readSlip(c, img);
  const b = c.calls[0].body;
  ok("reads a slip", r.ok && r.slip.lines.length === 2, r);
  ok("to xAI's Responses API", c.calls[0].url === "https://api.x.ai/v1/responses");
  ok("on Grok 4.7 unless told otherwise", b.model === "grok-4.7");
  ok("the photo as a data URL, before the instructions",
    b.input[0].content[0].type === "input_image" && b.input[0].content[0].image_url.startsWith("data:image/jpeg;base64,/9j/"));
  ok("asks for the schema, strictly", b.text.format.type === "json_schema" && b.text.format.strict === true);
  ok("tells xAI not to keep the invoice", b.store === false);
  ok("medium effort, to stay inside Netlify's 60 seconds", b.reasoning.effort === "medium");
  ok("a different model when SLIP_MODEL says so", (await readSlip(c, img, { model: "grok-x" })) && c.calls[1].body.model === "grok-x");
}
{
  const r = await readSlip(fake({ status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }] }), img);
  ok("a refusal is a sentence, not a crash", !r.ok && /PARTS/.test(r.error), r);
}
{
  const r = await readSlip(fake({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] }), img);
  ok("a slip too long to read says how to fix it", !r.ok && /two halves/.test(r.error), r);
}
{
  const r = await readSlip(fake({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "{nope" }] }] }), img);
  ok("garbled output is refused", !r.ok, r);
}
{
  let threw = null;
  try { await readSlip(fake({ error: "Incorrect API key" }, 401), img); } catch (e) { threw = e; }
  ok("a refused key is an error carrying its status", threw?.status === 401, threw);
}
{
  const c = fake({});
  const r = await readSlip(c, { image: "", mediaType: "image/jpeg" });
  ok("a bad photo never reaches the API", !r.ok && c.calls.length === 0);
}

console.log("\npart numbers:");
ok("LF-3000 is LF3000", normPn("LF-3000") === normPn("lf 3000"));
const catalog = [
  { id: "a", num: "LF3000", name: "Lube filter", shop: "Main", onHand: 4, cost: 18.99 },
  { id: "b", num: "LF3000", name: "Lube filter", shop: "HT-1294", onHand: 0, cost: 18.99 },
  { id: "c", num: "31-950", name: "Battery Grp 31", shop: "Main", onHand: 2, cost: 189.0 },
  { id: "d", num: "FF5052", name: "Fuel filter", shop: "Main", onHand: 1, cost: 22.5 },
  { id: "e", num: "OLD1", name: "Gone", shop: "Main", onHand: 0, cost: 1, active: false },
];
ok("matched across punctuation", matchPart({ partNumber: "LF-3000" }, catalog).status === "matched");
ok("the shop it is going to wins", matchPart({ partNumber: "LF-3000" }, catalog, "HT-1294").part.id === "b");
ok("otherwise the one with stock", matchPart({ partNumber: "LF-3000" }, catalog).part.id === "a");
const near = matchPart({ partNumber: "FIL FF5052" }, catalog);
ok("a line code in front is only a guess", near.status === "likely" && near.part.id === "d", near);
ok("a short number is never guessed at", matchPart({ partNumber: "950" }, catalog).status === "new");
ok("an inactive part is not matched", matchPart({ partNumber: "OLD1" }, catalog).status === "new");
ok("no number, no match", matchPart({ partNumber: null }, catalog).status === "new");

console.log("\nvendors:");
const vendors = [
  { id: "v1", name: "NAPA Auto Parts — Richmond", active: true },
  { id: "v2", name: "FleetPride", active: true },
  { id: "v3", name: "Rush Truck Center", active: true },
  { id: "v4", name: "Old Supplier Inc", active: false },
];
ok("NAPA finds the NAPA account", matchVendor("NAPA", vendors)?.id === "v1");
ok("case and punctuation ignored", matchVendor("FLEETPRIDE, INC.", vendors)?.id === "v2");
ok("an inactive vendor is not matched", matchVendor("Old Supplier", vendors) === null);
ok("a stranger is nobody", matchVendor("Bob's Hoses", vendors) === null);
ok("two letters match nothing", matchVendor("RT", vendors) === null);

console.log("\nprices:");
ok("a cent of rounding is not a change", !costDiffers(18.99, 18.995));
ok("a dollar is", costDiffers(19.99, 18.99));
ok("no price on the slip is not a change", !costDiffers(null, 18.99));

console.log("\nwhat is ticked for the person:");
{
  const slip = tidy(raw({
    lines: [
      ...raw().lines,
      { part_number: "CORE", description: "Battery core", qty: 1, unit_cost: 18, line_total: 18, is_core: true, unclear: null },
      { part_number: "FIL FF5052", description: "Fuel filter", qty: 1, unit_cost: 24.1, line_total: 24.1, is_core: false, unclear: null },
    ],
    subtotal: null,
  }));
  const plan = planSlip(slip, { parts: catalog, vendors, shop: "Main" });
  const [filter, battery, core, fuel] = plan.lines;
  ok("the vendor is found", plan.vendor?.id === "v1");
  ok("a matched part is ticked", filter.include && filter.match === "matched");
  ok("a new part is ticked", battery.include && battery.match === "new");
  ok("a core charge is not", !core.include);
  ok("a guessed match is not", !fuel.include && fuel.match === "likely");
  ok("…and says why", fuel.doubts.some((d) => /closest in the catalog/.test(d)));
  ok("a price that moved is flagged", fuel.priceChange === true);
  ok("a price that did not is not", filter.priceChange === false);

  ok("a new part needs a shop", whyNot(battery, "") !== "" && whyNot(battery, "Main") === "");
  ok("an unticked line is never in the way", whyNot(core, "") === "");
  ok("no quantity, no booking", whyNot({ ...filter, qty: "" }, "Main") !== "");

  const p = toApply(plan, { id: "slip-1", wo: "WO-26-0112", vehId: "veh", vendor: plan.vendor, slip, shop: "Main",
    source: "slip", photoPath: "x.jpg", who: "a@theallen.com" });
  ok("only ticked lines are sent", p.lines.length === 2, p.lines);
  ok("a matched line carries its part", p.lines[0].part_id === "a" && p.lines[0].part_number === "LF3000");
  ok("a new line carries its number and shop", p.lines[1].part_id === null && p.lines[1].part_number === "BAT 31" && p.lines[1].shop === "Main");
  ok("the catalog cost is not changed unless asked", p.lines.every((l) => !l.update_cost));
  ok("where it came from is on every line", p.lines.every((l) => l.source === "slip"));
  ok("the slip's own id goes with it, so a retry books nothing twice", p.id === "slip-1");
  ok("the slip itself goes with it", p.doc_number === "4471-221" && p.vendor_id === "v1" && p.photo_path === "x.jpg");
}

console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
