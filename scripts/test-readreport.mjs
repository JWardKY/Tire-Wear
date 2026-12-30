/* Tires → Tread readings: the counting rules, no browser.
   node scripts/test-readreport.mjs */
import { truckRows, readSummary, readsCsv, daysSince, ageBand, checksByTruck } from "../src/readReport.js";

let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const TODAY = "2026-12-30";
const fleet = [{ num: "DT-1", div: "DT" }, { num: "DT-2", div: "DT" }, { num: "DT-3", div: "DT" },
  { num: "DT-4", div: "DT" }, { num: "HT-9", div: "HT" }];
const tires = [
  { id: "a", veh: "DT-1", pos: "1L" }, { id: "b", veh: "DT-1", pos: "1R" },
  { id: "c", veh: "DT-1", pos: "3LO" }, { id: "x", veh: "DT-1", pos: "3RO", offDate: "2026-11-01" },
  { id: "d", veh: "DT-2", pos: "1L" }, { id: "e", veh: "DT-3", pos: "1L" },
  { id: "f", veh: "DT-4", pos: "1L" }, { id: "h", veh: "HT-9", pos: "1L" },
];
const r = (tire, date, d, odo, by = "") => ({ tire, date, d, odo, by });
const readings = [
  r("a", "2026-12-28", 20, 5000, "pat_doe@theallen.com"), r("b", "2026-12-28", 18, 5000, "sam.roe@theallen.com"),
  r("a", "2026-10-01", 24, 3000, "pat_doe@theallen.com"), r("x", "2026-10-01", 9, 3000, ""),
  r("a", "2026-12-28", 19, 5010, "pat_doe@theallen.com"),          // same tire twice on one day
  r("d", "2026-11-20", 15, 100), r("e", "2026-09-01", 22, 100),
  r("h", "2026-12-29", 30, 10),
];

ok("days count whole calendar days", daysSince("2026-12-28", TODAY) === 2 && daysSince("2026-11-30", TODAY) === 30);
ok("bands: 30 is fresh, 31 is due, 61 is late", ageBand(30) === "fresh" && ageBand(31) === "due" && ageBand(60) === "due" && ageBand(61) === "late" && ageBand(null) === "never");

const rows = truckRows(fleet, tires, readings, { today: TODAY });
ok("newest check first, never-read last", rows.map((x) => x.veh).join(",") === "HT-9,DT-1,DT-2,DT-3,DT-4", rows.map((x) => x.veh).join(","));
const t1 = rows.find((x) => x.veh === "DT-1");
ok("a check is one truck on one day", t1.checks.length === 2 && t1.checks[0].date === "2026-12-28");
ok("a tire read twice in a day counts once, at its later reading", t1.last.count === 2 && t1.last.read.find((x) => x.pos === "1L").d === 19);
ok("tires on the truck leave out the removed one", t1.onTruck === 3, t1.onTruck);
ok("who read it, as names", t1.last.by.join("|") === "Pat Doe|Sam Roe", t1.last.by.join("|"));
ok("the lowest tread on the check", t1.last.low.pos === "1R" && t1.last.low.d === 18);
ok("a removed tire's old reading still counts on its truck", t1.checks[1].read.some((x) => x.pos === "3RO"));
ok("steers listed first", checksByTruck(tires, readings).get("DT-1")[1].read[0].pos === "1L");
ok("a check with no reader recorded", rows.find((x) => x.veh === "DT-2").last.by.length === 0);

const s = readSummary(rows);
ok("summary: fresh, due, late, never", s.fresh === 2 && s.due === 1 && s.late === 1 && s.never === 1, JSON.stringify(s));

ok("fleet filter", truckRows(fleet, tires, readings, { today: TODAY, group: "x", groupOf: (d) => (d === "HT" ? "x" : "y") })
  .map((x) => x.veh).join() === "HT-9");
ok("truck search", truckRows(fleet, tires, readings, { today: TODAY, q: "dt-3" }).map((x) => x.veh).join() === "DT-3");

const csv = readsCsv(rows);
ok("CSV: a line per check plus never-read trucks", csv.length === 1 + 1 + 2 + 1 + 1 + 1, csv.length);
ok("CSV: never read says so", csv.some((l) => l[0] === "DT-4" && l[1] === "Never read"));

console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
