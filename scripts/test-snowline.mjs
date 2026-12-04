/* The snow removal timecard's rules.
   ─────────────────────────────────────────────────────────────────
   src/snowLine.js: what a snow card needs before it saves, and what it
   writes — a line per plow truck on the SNOW code (job 100810, Madison
   Co.), run back to back from the start time, and the day's punch when
   there is not one already.

     node scripts/test-snowline.mjs
*/
import { SNOW, JOB_LINE, snowCode, snowTrucks, linesOf, totalOf, finishOf, sayTime,
  whyNotReady, planOf, isSnow, snowHours } from "../src/snowLine.js";

let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const codes = [
  { code: "873", name: "Service", group: "Vehicle", jobNumber: "" },
  { code: "SNOW", name: "Snow Removal — Madison Co.", group: "Other", jobNumber: "100810." },
];
const vehicles = [{ id: "a", num: "DT-864" }, { id: "b", num: "DT-875" }, { id: "c", num: "DT-899" }];
const DATE = "2026-12-01";
const NOON = new Date(`${DATE}T12:00:00`).getTime();
const ctx = { codes, date: DATE, nowMs: NOON };

console.log("── the setup ──");
ok("job 100810, Madison Co.", SNOW.job === "100810" && /Madison Co\./.test(JOB_LINE), JOB_LINE);
ok("the SNOW code is found", snowCode(codes)?.code === "SNOW");
ok("…or any code carrying job 100810", snowCode([{ code: "X9", jobNumber: "100810." }])?.code === "X9");
ok("a turned-off code is not used", snowCode([{ code: "SNOW", active: false }]) === null);
ok("the plow trucks, DT-875 first",
  snowTrucks(vehicles).map((v) => v.num).join() === "DT-875,DT-864");
ok("a plow truck missing from the roster is left out",
  snowTrucks([{ id: "a", num: "DT-864" }]).map((v) => v.num).join() === "DT-864");

console.log("\n── the arithmetic ──");
ok("3:00 + 8.5 hr finishes 11:30", finishOf("03:00", 8.5) === "11:30");
ok("22:00 + 4 hr wraps to 02:00", finishOf("22:00", 4) === "02:00");
ok("3:00 reads as 3:00 AM", sayTime("03:00") === "3:00 AM");
ok("13:15 reads as 1:15 PM", sayTime("13:15") === "1:15 PM");
ok("midnight reads as 12:00 AM", sayTime("00:00") === "12:00 AM");
const s = { start: "03:00", hours: { b: "5", a: "3.5" }, note: "  Salted  Route 52 " };
ok("hours on two trucks", linesOf(s).length === 2 && totalOf(s) === 8.5);
ok("an empty box is no line", linesOf({ hours: { a: "", b: "4" } }).length === 1);

console.log("\n── what stops it ──");
ok("no start time", /time you started/.test(whyNotReady({ hours: { a: "4" } }, ctx)));
ok("no hours", /Put your hours on DT-875, DT-864 or Clays Ferry Shop/.test(whyNotReady({ start: "03:00", hours: {} }, ctx)),
  whyNotReady({ start: "03:00", hours: {} }, ctx));
ok("hours that are not a number", /not a number/.test(whyNotReady({ start: "03:00", hours: { a: "four" } }, ctx)));
ok("a minus figure", /not a number/.test(whyNotReady({ start: "03:00", hours: { a: "-2" } }, ctx)));
ok("past 18 hours in one run", /two days/.test(whyNotReady({ start: "01:00", hours: { a: "10", b: "9" } }, ctx)));
ok("a finish that has not happened yet",
  /finishes at 3:00 PM, which has not happened yet/.test(whyNotReady({ start: "07:00", hours: { a: "8" } }, ctx)),
  whyNotReady({ start: "07:00", hours: { a: "8" } }, ctx));
ok("no snow code set up", /no snow removal cost code/.test(whyNotReady(s, { ...ctx, codes: [] })));
ok("a good card is ready", whyNotReady(s, ctx) === "", whyNotReady(s, ctx));

console.log("\n── what it writes ──");
const p = planOf(s, { date: DATE, codes, hasPunch: false });
ok("a line per truck", p.entries.length === 2);
ok("…on the SNOW code", p.entries.every((e) => e.costCode === "SNOW"));
ok("…out on the job, not in the shop", p.entries.every((e) => e.where === "field"));
ok("…with job 100810 Madison Co. on it", p.entries.every((e) => e.jobLocation === JOB_LINE));
ok("…marked as snow removal", p.entries.every(isSnow));
ok("…and the hours as typed", p.entries.map((e) => e.hours).sort().join() === "3.5,5");
const [first, second] = p.entries;
ok("the first truck starts at the start time",
  first.stints[0].start === new Date(`${DATE}T03:00:00`).toISOString(), first.stints[0].start);
ok("the second starts where the first stopped", second.stints[0].start === first.stints[0].stop);
ok("the note is tidied", first.note === "Salted Route 52", first.note);
ok("no punch that day → the start and finish become the punch",
  p.punch && p.punch.start === "03:00" && p.punch.stop === "11:30", JSON.stringify(p.punch));
ok("a punch already there is left alone", planOf(s, { date: DATE, codes, hasPunch: true }).punch === null);
ok("snow hours are counted off the card",
  snowHours([...p.entries, { hours: 2, workTypes: ["Repair"] }]) === 8.5);

console.log("\n── shop time on a snow day ──");
const withShop = planOf({ start: "03:00", hours: { b: "5", shop: "1.5" } }, { date: DATE, codes, hasPunch: false });
const shopLine = withShop.entries.find((e) => !e.vehId);
ok("the shop hours are a line of their own", withShop.entries.length === 2 && !!shopLine);
ok("…with no truck, named Clays Ferry Shop", shopLine?.vehId === "" && shopLine?.unitLabel === "Clays Ferry Shop",
  JSON.stringify(shopLine));
ok("…in the shop, not out on the road", shopLine?.where === "shop");
ok("…charged to the snow job", shopLine?.costCode === "SNOW" && /^100810 — Madison Co\..*Clays Ferry Shop$/.test(shopLine?.jobLocation),
  shopLine?.jobLocation);
ok("…marked snow removal", isSnow(shopLine));
ok("the truck line still has its truck and no label",
  withShop.entries.find((e) => e.vehId === "b")?.unitLabel === "");
ok("shop hours alone are enough to save", whyNotReady({ start: "03:00", hours: { shop: "2" } }, ctx) === "");
ok("…and count toward the punch",
  planOf({ start: "03:00", hours: { b: "5", shop: "1.5" } }, { date: DATE, codes }).punch.stop === "09:30");

console.log(bad ? `\n${bad} failed` : "\nall good");
process.exit(bad ? 1 : 0);
