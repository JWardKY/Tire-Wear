/* The pulled-tires report: which tires are in it, how they are grouped,
   what counts as an early failure, and the tread-thrown-away money.
   node scripts/test-pullreport.mjs */
import { pulledRows, tally, summary, csvOf, unusedValue, NOT_RECORDED }
  from "../src/pullReport.js";

let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const T = (id, o) => ({ id, veh: "DT-1", pos: "3RO", brand: "Acme", model: "X1", type: "virgin",
  caps: null, newDepth: 28, cost: 500, onDate: "2026-01-01", onOdo: 1000,
  offDate: "2026-06-01", offOdo: 21000, offReason: "Worn out", notes: "", ...o });

const tires = [
  T("a"),                                                          // worn out
  T("b", { offReason: "Tire blew", offDate: "2026-07-01", offOdo: 11000 }),
  T("c", { offReason: "Road hazard", veh: "HT-9", pos: "1L", cost: null }),   // no price
  T("d", { offReason: "  ", offDate: "2026-03-01" }),             // blank reason
  T("e", { offReason: "Retread failure", type: "retread", caps: 2, offDate: "2026-08-01" }),
  T("f", { offDate: null, offOdo: null, offReason: null }),       // still on the truck
  T("g", { offReason: "Rotated off", offDate: "2025-12-01" }),
];
const stats = {
  a: { depth: 4, pull: 4 }, b: { depth: 16, pull: 4 }, c: { depth: 10, pull: 6 },
  d: { depth: 5, pull: 4 }, e: { depth: 30, pull: 4 }, g: { depth: 12, pull: 4 },
};
const opts = { stats, roleOf: (t) => (t.pos.startsWith("1") ? "Steer" : "Drive"),
  groupOf: (t) => (t.veh.startsWith("HT") ? "haul2" : "haul") };

console.log("── which tires ──");
let rows = pulledRows(tires, opts);
ok("only tires that came off", rows.length === 6 && !rows.some((r) => r.id === "f"));
ok("newest first", rows[0].id === "e" && rows[rows.length - 1].id === "g",
  rows.map((r) => r.id).join(","));
ok("a blank reason reads as not recorded", rows.find((r) => r.id === "d").reason === NOT_RECORDED);
ok("miles run is off minus on", rows.find((r) => r.id === "b").miles === 10000);
ok("the axle comes from the truck", rows.find((r) => r.id === "c").role === "Steer");

console.log("\n── early failures ──");
ok("a blowout is a failure", rows.find((r) => r.id === "b").failure);
ok("a retread failure is a failure", rows.find((r) => r.id === "e").failure);
ok("worn out is not", !rows.find((r) => r.id === "a").failure);
ok("rotated off is not", !rows.find((r) => r.id === "g").failure);
ok("not recorded is not", !rows.find((r) => r.id === "d").failure);

console.log("\n── tread thrown away ──");
/* 500 x (16-4)/(28-4) = 250 */
ok("half the usable tread left is half the price", rows.find((r) => r.id === "b").lost === 250,
  rows.find((r) => r.id === "b").lost);
ok("more tread than it went on with is capped at the price", unusedValue(T("z"), { depth: 30, pull: 4 }) === 500);
ok("at or under the pull depth is nothing", unusedValue(T("z"), { depth: 3, pull: 4 }) === 0);
ok("no price, no figure", rows.find((r) => r.id === "c").lost === null);
ok("no reading, no figure", unusedValue(T("z"), { pull: 4 }) === null);
ok("a tire that finished its job is never counted", rows.find((r) => r.id === "a").lost === null);

console.log("\n── filters ──");
ok("from", pulledRows(tires, { ...opts, from: "2026-06-01" }).map((r) => r.id).sort().join() === "a,b,c,e");
ok("to", pulledRows(tires, { ...opts, to: "2026-03-01" }).map((r) => r.id).sort().join() === "d,g");
ok("fleet", pulledRows(tires, { ...opts, group: "haul2" }).map((r) => r.id).join() === "c");
ok("reason", pulledRows(tires, { ...opts, reason: "Tire blew" }).map((r) => r.id).join() === "b");

console.log("\n── the figures ──");
const s = summary(rows);
ok("six pulled", s.total === 6);
ok("three early failures, 50%", s.failures === 3 && s.failurePct === 50, JSON.stringify(s));
ok("one with no reason", s.notRecorded === 1);
/* b 250 + e 500 (30/32 left, capped); c has no price */
ok("money thrown away adds the priced ones", s.lost === 750, s.lost);
ok("…and says one failure had no price", s.lostCounted === 2 && s.lostMissing === 1);
ok("trucks counted once", s.trucks === 2);

const byReason = tally(rows, (r) => r.reason);
ok("one group per reason", byReason.length === 6);
const blew = byReason.find((g) => g.name === "Tire blew");
ok("a reason group knows it is a failure", blew.failure && blew.n === 1 && blew.lost === 250);
const byTruck = tally(rows, (r) => r.veh);
ok("biggest group first", byTruck[0].name === "DT-1" && byTruck[0].n === 5 && byTruck[0].failures === 2,
  JSON.stringify(byTruck[0]));
ok("share is of the rows given", byTruck[0].pct === 83);

console.log("\n── the CSV ──");
const csv = csvOf(rows);
ok("a header and one line per tire", csv.length === 7 && csv[0][0] === "Date off");
ok("the reason and failure flag are in it",
  csv.some((r) => r[1] === "DT-1" && r[8] === "Tire blew" && r[9] === "yes"));

console.log(bad ? `\n${bad} check(s) FAILED` : "\nAll good");
process.exit(bad ? 1 : 0);
