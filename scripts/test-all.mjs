/* Runs every suite and believes the exit code, not the output.

   This exists because of a real mistake: the suites were being checked by
   grepping their output for "!!", and a cleanup failure does not print
   "!!" — it prints "CLEANUP DID NOT FINISH". So a run that left a row in
   the production database was read as clean. The scripts had said so
   plainly and the check could not see it.

   Run:
     set -a && . ./.env.local && set +a && node scripts/test-all.mjs
*/
import { spawnSync } from "node:child_process";

const SUITES = [
  ["test-motive", "Motive sync logic, on fixtures — needs no key"],
  ["test-writeback", "telling Motive a defect was repaired: the safeguards — needs no key"],
  ["test-dvirphotos", "DVIR photos, driver and miles copied out of Motive — needs no key"],
  ["test-identity", "who work gets recorded against — needs no key"],
  /* Both of these run without a key, and both exist because of the same
     mistake: the Now board shipped selecting a column that was not
     there. check-columns reads the source; test-nowboard drives the
     built app in a browser. It needs the app served first — see its
     header — and is skipped rather than failed when nothing answers. */
  ["check-columns", "every column the app selects, against the real schema"],
  ["test-payrollformat", "the payroll CSV against Jason's own workbook — needs no key"],
  ["test-dberror", "turning a database error into a sentence — needs no key"],
  ["test-punch", "correcting a punch — the clock arithmetic, needs no key"],
  ["test-geo", "where a punch happened — never stops a punch, needs no key"],
  ["test-truckfile", "finding a truck and adding its file up — needs no key"],
  ["test-duals", "duals that do not match — needs no key"],
  ["test-tread", "tread that cannot be right — needs no key"],
  ["test-move", "moving a tire to another wheel — needs no key"],
  ["test-pickunit", "finding a unit by typing its number — needs no key"],
  ["test-retread", "how many times a casing has been capped — needs no key"],
  ["test-axlerole", "which axle a wheel is on — needs no key"],
  ["test-cardready", "why Save timecard is grey — needs no key"],
  ["test-pullodo", "the odometer a tire comes off at — needs no key"],
  ["test-cardlists", "what a day was spent on, in one cell — needs no key"],
  ["test-motiveunit", "Motive's fleet turned into units — needs no key"],
  ["test-fleetgroup", "which fleet a comparison is about — needs no key"],
  ["test-workorderpage", "a work order as a page — needs no key"],
  ["test-partqty", "how many came off the shelf — needs no key"],
  ["test-tiremodel", "the tire catalog — needs no key"],
  ["test-tirecost", "what a tire costs, per 32nd and per mile — needs no key"],
  ["test-priceflow", "a catalog price reaching the tires on the trucks — needs no key"],
  ["test-pullreason", "why a tire came off — needs no key"],
  ["test-pullreport", "the pulled-tires report — needs no key"],
  ["test-dashboard", "the Shop dashboard's counting rules — needs no key"],
  ["test-defectarchive", "Waiting on Motive archives repairs over 30 days — needs the built app"],
  ["test-newpart", "adding a part by hand: the rules — needs no key"],
  ["test-driveline", "driving time on a timecard — needs no key"],
  ["test-jobclock", "the clock the job screens share — needs no key"],
  ["test-cardedit", "a supervisor changing somebody else's hours — needs no key"],
  ["test-doublepunch", "two punches for one shift — needs no key"],
  ["test-tireforecast", "when tires will need replacing — needs no key"],
  ["test-truckreport", "a truck file as a CSV and a PDF — needs no key"],
  ["test-pmfromcard", "the PM a timecard implies, and the odometer check — needs no key"],
  ["test-snowline", "a snow removal card: what it needs and what it writes — needs no key"],
  ["test-workorderedit", "editing, holding, cancelling, reopening an order; putting its parts right — needs no key"],
  ["test-slip", "reading a photographed slip and matching it to the catalog — needs no key"],
  ["test-poconfirm", "emailing an order to a vendor and the vendor confirming it — needs no key"],
  ["test-nowboard", "the Now board in a real browser — needs the app served"],
  ["test-punchboard", "fixing a missed punch in a real browser — needs the app served"],
  ["test-geoboard", "where a punch happened, granted and refused — needs the app served"],
  ["test-ipad", "every screen at iPad size: no sideways scroll, 44px taps, no iOS zoom — needs the app served"],
  ["test-truckboard", "the truck file in a real browser — needs the app served"],
  ["test-dualboard", "mismatched duals on the Tires screen — needs the app served"],
  ["test-treadboard", "impossible tread on the Tires screen — needs the app served"],
  ["test-fleetboard", "Tires fleet: an open truck gets the whole page — needs the app served"],
  ["test-moveboard", "moving and swapping tires in a browser — needs the app served"],
  ["test-pickboard", "typing a unit number on a timecard — needs the app served"],
  ["test-retreadboard", "recording a retread's cap count — needs the app served"],
  ["test-analysisboard", "a brand chart per axle — needs the app served"],
  ["test-pulledboard", "Tires → Pulled tires — needs the app served"],
  ["test-readreport", "Tires → Tread readings, the counting rules — needs no key"],
  ["test-readsboard", "Tires → Tread readings — needs the app served"],
  ["test-shellboard", "the frame and the Shop dashboard — needs the app served"],
  ["test-phoneboard", "the app on a phone: bottom bar, home, cards — needs the app served"],
  ["test-addpartboard", "Parts → Add a part — needs the app served"],
  ["test-greyboard", "a grey Save button that says why — needs the app served"],
  ["test-pullboard", "pulling a tire nobody has gauged — needs the app served"],
  ["test-cardboard", "the unit and cost-code columns — needs the app served"],
  ["test-fleetboard", "equipment in the app, off the Tires page — needs the app served"],
  ["test-analysisfleet", "light trucks analysed on their own — needs the app served"],
  ["test-orderpage", "a work order printed — needs the app served"],
  ["test-partsboard", "changing a part quantity on a tablet — needs the app served"],
  ["test-catalogboard", "picking a tire out of the catalog — needs the app served"],
  ["test-costboard", "cost per 32nd and per mile on the Analysis page — needs the app served"],
  ["test-priceboard", "pricing the tires a catalog row is fitted to — needs the app served"],
  ["test-reasonboard", "the reasons a tire can be pulled for — needs the app served"],
  ["test-driveboard", "the Driving tab on a timecard — needs the app served"],
  ["test-treadclock", "clocking a tread walk-around onto a timecard — needs the app served"],
  ["test-gapboard", "closing a gap on somebody else's card — needs the app served"],
  ["test-forecastboard", "the replacement forecast on the Analysis tab — needs the app served"],
  ["test-pmboard", "the PM board by truck, and a card that records its own PM — needs the app served"],
  ["test-snowboard", "the Snow removal tab on the timecard — needs the app served"],
  ["test-slipboard", "scanning a slip onto a work order at iPad size — needs the app served"],
  ["test-dvirboard", "the driver's DVIR photo on the Defects board and the work order — needs the app served"],
  ["test-photoboard", "a mechanic's photos on a work order and a PM — needs the app served"],
  ["test-woeditboard", "changing a work order and its parts from its own page — needs the app served"],
  ["test-vendorboard", "vendors with their salesman, and sending them an order — needs the app served"],
  ["test-tireedit", "correcting a tire already on a truck — needs the app served"],
  ["test-offline", "a save that never reached the server — needs the app served"],
  ["test-tires", "tread, mounting, pulling, wear rates"],
  ["test-shop", "defects and PM"],
  ["test-pins", "PIN plumbing — the security properties"],
  ["test-timecards", "time entries and the hours rollup"],
  ["test-payroll", "the payroll export, the card board and the work log"],
  ["test-parts", "stock, movements, CSV import"],
  ["test-setup", "the roster and the cost-code paste"],
  ["test-now", "the punch clock and the Now board"],
  ["test-purchasing", "vendors, ordering, receiving, requests"],
  ["test-work", "work orders and the history view"],
  ["check-anon-access", "what the anon key can reach"],
];

/* A suite that could not run is not a suite that passed. Exit 0 would
   have counted a skip as a green tick, which is the same mistake as
   grepping the output for "!!" and calling a cleanup failure clean. 
   Exit 3 means "did not run", and it is reported as itself. */
const SKIP = 3;

let failed = [], skipped = [];
for (const [name, what] of SUITES) {
  const r = spawnSync(process.execPath, [`scripts/${name}.mjs`], { encoding: "utf8" });
  const out = (r.stdout || "") + (r.stderr || "");
  const n = (out.match(/ {2}ok {2}/g) || []).length;
  if (r.status === SKIP) {
    console.log(`  SKIP  ${name.padEnd(18)}             ${what}`);
    console.log(out.split("\n").filter((l) => l.trim())
                   .map((l) => "        " + l).join("\n"));
    skipped.push(name);
  } else if (r.status === 0) {
    console.log(`  PASS  ${name.padEnd(18)} ${String(n).padStart(3)} checks   ${what}`);
  } else {
    console.log(`  FAIL  ${name.padEnd(18)} exit ${r.status}   ${what}`);
    console.log(out.split("\n").filter((l) => l.trim()).slice(-12)
                   .map((l) => "        " + l).join("\n"));
    failed.push(name);
  }
}

if (skipped.length) {
  console.log(`\n${skipped.length} suite(s) did not run: ${skipped.join(", ")}`);
}
console.log(failed.length
  ? `\n${failed.length} suite(s) failed: ${failed.join(", ")}`
  : skipped.length
    ? "\nno suite failed, but the ones above did not run"
    : "\nall suites passed");
process.exit(failed.length ? 1 : 0);
