/* A photographed day sheet, read and matched.
   ─────────────────────────────────────────────────────────────────
   The reader is the part that can be wrong, so these check what stands
   between a misread and somebody's pay: a truck number that is not a
   truck is never swapped for one that is, a smudged digit offers the
   trucks it could be, the work order on the line is used as a second
   witness, hours written as ½ or 2 1/2 come out right, and a line with
   no truck, no hours or no cost code cannot be saved.

   The reader is given a fake xAI, so this needs no API key, no
   database and no browser. */
process.env.VITE_SUPABASE_URL ||= "https://example.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY ||= "placeholder";

const { tidy, hoursOf, readSheet, promptFor, SCHEMA, WORK_TYPES: SERVER_TYPES } =
  await import("../netlify/functions/lib/sheet.mjs");
const { matchUnit, findOrder, shopWorkFor, reviewLines, blockers, toEntry, clockCheck } =
  await import("../src/sheetMatch.js");
const { WORK_TYPES } = await import("../src/timeData.js");

let bad = 0;
const ok = (l, v, got) => {
  if (!v) bad++;
  console.log(`  ${v ? "ok" : "!!"}  ${l}${!v && got !== undefined ? `\n        got: ${JSON.stringify(got)}` : ""}`);
};

const FLEET = [
  { id: "v1804", num: "DT-1804" }, { id: "v1864", num: "DT-1864" },
  { id: "v1802", num: "DT-1802" }, { id: "v1812", num: "DT-1812" }, { id: "v1822", num: "DT-1822" },
  { id: "v1134", num: "HT-1134" }, { id: "v746", num: "HT-746" }, { id: "d746", num: "DT-746" },
];
const CODES = [
  { code: "873", name: "Service", group: "Vehicle" }, { code: "878", name: "Tire Group", group: "Vehicle" },
  { code: "800", name: "Brake System", group: "Vehicle" }, { code: "805", name: "Cab / Body / Cosmetic", group: "Vehicle" },
  { code: "SHOP-CF", name: "Clays Ferry Shop", group: "Shop" }, { code: "SNOW", name: "Snow", group: "Other" },
];
const ORDERS = [{ wo: "WO-26-0213", vehId: "v1864" }, { wo: "WO-26-0300", vehId: "v1134" }];

const line = (over = {}) => ({ unit: "DT-1804", hours_written: "2.5", hours: 2.5, what: "15K service, greased",
  parts: "oil filter", work_order: null, kind: "PM service", cost_code: "873", unclear: null, ...over });

console.log("the server and the app agree on the kinds of work:");
ok("same list", JSON.stringify(SERVER_TYPES) === JSON.stringify(WORK_TYPES), { SERVER_TYPES, WORK_TYPES });

console.log("hours as written:");
for (const [w, want] of [["2.5", 2.5], ["2½", 2.5], ["½", 0.5], ["1/2", 0.5], ["2 1/2", 2.5], ["3 hrs", 3],
  ["1,5", 1.5], [".5", 0.5], ["", null], ["two", null], ["0", null]]) {
  ok(`"${w}" is ${want}`, hoursOf(w) === want, hoursOf(w));
}

console.log("what comes back from the photo:");
{
  const s = tidy({ readable: true, problem: null, name: "Pat", date: "12/16", lines: [line()] }, CODES);
  ok("one line, no doubts", s.lines.length === 1 && s.lines[0].doubts.length === 0, s.lines[0]);
  ok("the cost code kept when it is one of ours", s.lines[0].costCode === "873");
}
{
  const s = tidy({ readable: true, lines: [line({ cost_code: "999" })] }, CODES);
  ok("a cost code that is not ours is dropped, not kept", s.lines[0].costCode === "", s.lines[0]);
}
{
  const s = tidy({ readable: true, lines: [line({ hours_written: "2½", hours: 5 })] }, CODES);
  ok("hours the model read differently from the writing: the writing wins", s.lines[0].hours === 2.5, s.lines[0]);
  ok("…and the line is flagged", s.lines[0].doubts.some((d) => /written as/.test(d)), s.lines[0].doubts);
}
{
  const s = tidy({ readable: true, lines: [line({ hours_written: null, hours: null })] }, CODES);
  ok("no hours read is said, not invented", s.lines[0].hours === null && s.lines[0].doubts.some((d) => /hours/.test(d)));
}
{
  const s = tidy({ readable: true, lines: [line({ hours_written: "30", hours: 30 })] }, CODES);
  ok("more than a day is not taken", s.lines[0].hours === null, s.lines[0]);
}
{
  const s = tidy({ readable: true, lines: [line({ unit: "Shop", kind: "Shop time", what: "parts run to Napa", cost_code: "873" })] }, CODES);
  ok("shop time is shop time", s.lines[0].shop && s.lines[0].unit === "SHOP");
  ok("…with no truck cost code on it", s.lines[0].costCode === "", s.lines[0]);
}
{
  const s = tidy({ readable: true, lines: [line(), { unit: null, hours_written: null, hours: null, what: null,
    parts: null, work_order: null, kind: "Repair", cost_code: null, unclear: null }] }, CODES);
  ok("an empty row is dropped", s.lines.length === 1, s.lines);
}

console.log("matching a truck number:");
ok("exact", matchUnit("DT-1804", FLEET).vehId === "v1804");
ok("written without the dash", matchUnit("dt 1804", FLEET).vehId === "v1804");
ok("a bare number only one truck carries", matchUnit("1804", FLEET).vehId === "v1804");
{
  const m = matchUnit("746", FLEET);
  ok("a bare number two trucks carry is asked, not picked", !m.vehId && m.problem === "several"
    && m.picks.map((p) => p.num).join() === "DT-746,HT-746", m);
}
{
  const m = matchUnit("DT-1846", FLEET);
  ok("a number that is not a truck is never swapped for one", !m.vehId && m.problem === "unknown", m);
  ok("…the near miss is offered", m.picks.some((p) => p.num === "DT-1864"), m.picks);
}
{
  const m = matchUnit("DT-18?2", FLEET);
  ok("a smudged digit is never guessed", !m.vehId && m.problem === "unclear", m);
  ok("…the trucks it could be are offered", m.picks.map((p) => p.num).join() === "DT-1802,DT-1812,DT-1822", m.picks);
}
ok("nothing written", matchUnit("", FLEET).problem === "missing");
ok("a near miss stays in the same prefix", !matchUnit("HT-1864", FLEET).picks.some((p) => p.num === "DT-1864"));

console.log("work orders:");
ok("26-0213 is WO-26-0213", findOrder("26-0213", ORDERS)?.vehId === "v1864");
ok("wo 26-0213 is WO-26-0213", findOrder("wo 26-0213", ORDERS)?.vehId === "v1864");
ok("an order that does not exist is nothing", findOrder("26-9999", ORDERS) === null);

console.log("shop time words:");
ok("parts run", shopWorkFor("parts run to Napa") === "Parts run / pickup");
ok("cleanup", shopWorkFor("swept the bay") === "Shop cleanup / housekeeping");
ok("anything else", shopWorkFor("helped Bob") === "Other shop time");

console.log("the review lines:");
const sheet = tidy({ readable: true, lines: [
  line(),
  line({ unit: "DT-1846", hours_written: "3", hours: 3, what: "L/S mirror", work_order: "26-0213", kind: "Repair", cost_code: "805" }),
  line({ unit: "DT-18?2", hours_written: "1/2", hours: 0.5, what: "checked tires", kind: "Tires", cost_code: "878", unclear: "truck number smudged" }),
  line({ unit: "SHOP", hours_written: "1", hours: 1, what: "parts run", kind: "Shop time", cost_code: null }),
  line({ unit: "HT-1134", hours_written: "1.5", hours: 1.5, what: "air leak", kind: "Repair", cost_code: "800", work_order: "26-0213" }),
] }, CODES);
const rl = reviewLines(sheet, { vehicles: FLEET, orders: ORDERS, codes: CODES, shopCode: "SHOP-CF" });
const by = (w) => rl.find((l) => l.written === w);
ok("five lines", rl.length === 5, rl.length);
ok("a good line can be saved", blockers(by("DT-1804")).length === 0, blockers(by("DT-1804")));
{
  const l = by("DT-1846");
  ok("DT-1846 has no truck", !l.vehId);
  ok("…the work order's truck is offered first", l.picks[0]?.num === "DT-1864", l.picks);
  ok("…and the reason is given", /WO-26-0213 is on DT-1864/.test(l.hint), l.hint);
  ok("…and it cannot be saved yet", blockers(l).some((b) => /No truck DT-1846/.test(b)), blockers(l));
  ok("…until the truck is picked", blockers({ ...l, vehId: "v1864" }).length === 0);
}
ok("the smudged line cannot be saved", blockers(by("DT-18?2")).some((b) => /Couldn't read/.test(b)));
ok("shop time gets the shop", by("SHOP").shop && by("SHOP").costCode === "SHOP-CF" && blockers(by("SHOP")).length === 0, by("SHOP"));
ok("a work order on a different truck is pointed out", /not HT-1134/.test(by("HT-1134").hint), by("HT-1134").hint);
ok("shop time with no shop picked asks for one", blockers({ ...by("SHOP"), costCode: "" }).some((b) => /which shop/.test(b)));
ok("no hours blocks", blockers({ ...by("DT-1804"), hours: "" }).some((b) => /Hours/.test(b)));
ok("no cost code blocks", blockers({ ...by("DT-1804"), costCode: "" }).some((b) => /cost code/.test(b)));
ok("a line left off is not checked", blockers({ ...by("DT-18?2"), dropped: true }).length === 0);

console.log("what gets saved:");
{
  const e = toEntry({ ...by("DT-1804") }, { date: "2026-12-16", who: "Pat", num: "DT-1804" });
  ok("the truck, the hours, the code", e.vehId === "v1804" && e.hours === 2.5 && e.costCode === "873", e);
  ok("the kind of work", e.workTypes.join() === "PM service", e.workTypes);
  ok("what was done and the parts", e.workPerformed === "15K service, greased · Parts: oil filter", e.workPerformed);
  ok("marked as from the sheet", e.note === "From day sheet");
}
{
  const e = toEntry(by("SHOP"), { date: "2026-12-16", who: "Pat" });
  ok("shop time is a label and the shop's code", !e.vehId && e.unitLabel === "Parts run / pickup" && e.costCode === "SHOP-CF", e);
}

console.log("against the clock:");
{
  const c = clockCheck([{ hours: "2.5" }, { hours: "3" }, { hours: "2" }], { clockHours: 8, booked: 0 });
  ok("half an hour short is said", c.note === "Half an hour on the clock isn't on any line.", c);
  const d = clockCheck([{ hours: "2.5" }, { hours: "3" }], { clockHours: 8, booked: 2.5 });
  ok("what is already on the day counts", d.note === "", d);
  const e = clockCheck([{ hours: "6" }, { hours: "3", dropped: true }], { clockHours: 4, booked: 0 });
  ok("more than the clock is said, and a left-off line does not count", /2 hours more/.test(e.note), e);
  ok("no clock, no complaint", clockCheck([{ hours: "3" }], { clockHours: 0 }).note === "");
}

console.log("the call to the reader:");
{
  let sent;
  const post = async (url, body) => { sent = body; return { status: 200, json: { model: "m", output: [{ type: "message",
    content: [{ type: "output_text", text: JSON.stringify({ readable: true, problem: null, name: null, date: null,
      lines: [line()] }) }] }] } }; };
  const r = await readSheet(post, { image: "QUJD", mediaType: "image/jpeg" }, { codes: CODES });
  ok("reads", r.ok && r.sheet.lines.length === 1, r);
  ok("not kept by xAI", sent.store === false);
  ok("the shop's cost codes are in the prompt", /873 = Service/.test(sent.input[0].content[1].text));
  ok("snow is not offered for truck work", !/SNOW/.test(sent.input[0].content[1].text));
  ok("the schema is strict", sent.text.format.strict === true && sent.text.format.schema === SCHEMA);
}
{
  const post = async () => ({ status: 200, json: { output: [{ type: "message", content: [{ type: "output_text",
    text: JSON.stringify({ readable: false, problem: "a photo of a tire", name: null, date: null, lines: [] }) }] }] } });
  const r = await readSheet(post, { image: "QUJD", mediaType: "image/jpeg" }, {});
  ok("not a day sheet is said in a sentence", !r.ok && /doesn't look like a day sheet/.test(r.error), r);
}
{
  const r = await readSheet(async () => { throw new Error("should not be called"); }, { image: "", mediaType: "image/jpeg" });
  ok("no photo is refused before anything is spent", !r.ok && r.status === 400, r);
}
ok("the prompt tells it never to guess a truck", /Never swap in a different number/.test(promptFor([])));

console.log(bad ? `\n${bad} check(s) failed` : "\nall day sheet checks pass");
process.exit(bad ? 1 : 0);
