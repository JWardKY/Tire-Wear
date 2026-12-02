/* What the card notices, and what it leaves alone.
   ─────────────────────────────────────────────────────────────────
   src/pmFromCard.js reads a timecard line and ticks the PM it implies.
   The phrases below are what the shop actually wrote between September
   and December — the ones that should have reached the PM board and
   did not, and the ones that mention grease or a service and are not
   a PM at all. A wrong tick puts a service on a truck that never had
   it, so the second list matters as much as the first.

   Then src/pmOdo.js: the odometer check, with the two real slips that
   put DT-873 and DT-870 a hundred thousand miles overdue.

     node scripts/test-pmfromcard.mjs
*/
import { kindsIn, kindOf, suggestServices, autoPm, PM_TYPE, ANNUAL_TYPE }
  from "../src/pmFromCard.js";
import { checkOdo, sayFar, blocksSave, confirmed, odoToSave, FAR_MILES }
  from "../src/pmOdo.js";
import { whyNotReady } from "../src/cardReady.js";

let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };
const kinds = (text, workTypes = []) => [...kindsIn({ text, workTypes })].sort().join(",");

console.log("── grease, as written ──");
for (const t of ["Grease", "Greased", "Greased Truck, went over truck, checked lights",
  "inspected steering system  and greased front end", "Greased and replaced tarp",
  "Changed 4RO tire with used tire and greased", "Cleaned and Greased fifth wheel",
  "Refilled rear end and tightened bolts as well as grease", "Chassis lube"]) {
  ok(`"${t}" is a grease`, kinds(t).includes("grease"), kinds(t));
}

console.log("\n── grease that is not a chassis lube ──");
for (const t of ["Kingpins Grease cap was missing on driver side drop axle, re-installed new cap",
  "Checked rear end grease on truck", "Extracting bolts from trunnion bushing grease cap",
  "Tighten rear end bolts and fill lower and upper grease"]) {
  ok(`"${t.slice(0, 50)}" is not`, !kinds(t).includes("grease"), kinds(t));
}

console.log("\n── the 15K service ──");
for (const t of ["Serviced truck", "Service", "Cb service", "Performed general 15k service, changed all filters",
  "Replaced tarp and adjusted tarp arms. Serviced truck", "Changed oil and oil filter",
  "Performed 15k Service-Inspection. Greased Truck as well."]) {
  ok(`"${t.slice(0, 50)}" is a service`, kinds(t).includes("service"), kinds(t));
}
ok("…and the last one is a grease as well", kinds("Performed 15k Service-Inspection. Greased Truck as well.") === "grease,service");

console.log("\n── not a service ──");
for (const t of ["Added filters for service", "Filters fOR SERVICE",
  "Restock parts and supplies on service truck", "changed oil and filter in truck  assisted with service",
  "Replaced fuel filters and NOx In", "Found oil canister for oil filter leaking. Replaced o-ring and oil filter",
  "Looked at engine for coolant leak, found nothing but had to add 3 gal of oil", "Hub oil"]) {
  ok(`"${t.slice(0, 50)}" is not`, !kinds(t).includes("service"), kinds(t));
}

console.log("\n── the annual ──");
ok("DOT / annual ticked is an annual", kinds("", [ANNUAL_TYPE]) === "annual");
ok("\"Performed annual inspection\" is one", kinds("Performed annual inspection") === "annual");
ok("\"Coolant Filter\" is nothing", kinds("Coolant Filter") === "");

console.log("\n── naming ──");
ok("15K service is the service", kindOf("15K service") === "service");
ok("an older name still works", kindOf("Engine oil & filter") === "service");
ok("Chassis lube / grease is the grease", kindOf("Chassis lube / grease") === "grease");
ok("DOT annual inspection is the annual", kindOf("DOT annual inspection") === "annual");
ok("Brake inspection is none of them", kindOf("Brake inspection & adjust") === "");

const programs = [
  { id: "svc", name: "15K service", active: true },
  { id: "gr", name: "Chassis lube / grease", active: true },
  { id: "dot", name: "DOT annual inspection", active: true },
  { id: "air", name: "Air filter", active: false },
  { id: "brk", name: "Brake inspection & adjust", active: true },
];

console.log("\n── which services ──");
ok("grease and service → both",
  suggestServices({ workPerformed: "Serviced truck, greased", workTypes: [] }, programs).sort().join() === "gr,svc");
ok("a turned-off service is never suggested",
  !suggestServices({ workPerformed: "Service", workTypes: [] },
    [...programs, { id: "oil-old", name: "Engine oil", active: false }]).includes("oil-old"));

console.log("\n── on the card ──");
const card = { vehId: "v1", workTypes: [], workPerformed: "Grease", pmPrograms: [] };
let p = autoPm(card, programs);
ok("typing Grease ticks the grease", p && p.pmPrograms.join() === "gr", JSON.stringify(p));
ok("…and PM service, so the card asks the rest", p && p.workTypes.includes(PM_TYPE));
ok("…marked as ticked by the card", p && p.pmAuto === true);
let c2 = { ...card, ...p };
ok("nothing more to do once it says so", autoPm(c2, programs) === null);
p = autoPm({ ...c2, workPerformed: "" }, programs);
ok("deleting the word takes back what the card ticked",
  p && p.pmPrograms.length === 0 && !p.workTypes.includes(PM_TYPE), JSON.stringify(p));
ok("a mechanic who ticked PM themselves keeps it",
  autoPm({ ...c2, workPerformed: "", pmAuto: false }, programs) === null);
ok("once they touch the ticks, the card stops guessing",
  autoPm({ ...card, pmTouched: true }, programs) === null);
ok("shop time is never a PM", autoPm({ ...card, vehId: null }, programs) === null);
ok("words that imply nothing change nothing",
  autoPm({ ...card, workPerformed: "Replaced tailgate latch" }, programs) === null);
p = autoPm({ ...card, workPerformed: "", workTypes: [ANNUAL_TYPE] }, programs);
ok("ticking DOT / annual records the annual", p && p.pmPrograms.join() === "dot", JSON.stringify(p));

console.log("\n── the odometer ──");
ok("DT-873: 283,625 typed, Motive 383,425 — far", checkOdo("283625", 383425).state === "far");
ok("DT-870: 243,315 typed, Motive 343,316 — far", checkOdo(243315, 343316).state === "far");
ok("…and it says which way and by how much",
  /99,800 miles less/.test(sayFar("283625", 383425)), sayFar("283625", 383425));
ok("a few hundred miles off is normal", checkOdo("383625", 383425).state === "ok");
ok(`exactly ${FAR_MILES} off is still fine`, checkOdo(100000 + FAR_MILES, 100000).state === "ok");
ok("one more is not", checkOdo(100001 + FAR_MILES, 100000).state === "far");
ok("commas typed are read", checkOdo("383,625", 383425).state === "ok");
ok("blank is not an error", checkOdo("", 383425).state === "blank");
ok("nothing to check against is not an error", checkOdo("50000", null).state === "nomotive");
ok("far and not confirmed blocks the save", blocksSave("283625", 383425, ""));
ok("far and confirmed does not", !blocksSave("283625", 383425, "283625"));
ok("changing the number after confirming asks again", blocksSave("283626", 383425, "283625"));
ok("confirmed reads through commas", confirmed("283,625", "283625"));
ok("blank saves Motive's reading", odoToSave("", 383425) === 383425);
ok("typed saves what was typed", odoToSave("383,625", 383425) === 383625);
ok("blank with no Motive saves nothing", odoToSave("", null) === null);

console.log("\n── the card will not save a far-off odometer ──");
const pmCard = { vehId: "v1", costCode: "873", hours: "2", workTypes: [PM_TYPE],
  pmPrograms: ["svc"], pmOdo: "283625", pmMotive: 383425, pmOdoOk: "" };
ok("DT-873's slip stops the card", /does not match Motive/.test(whyNotReady(pmCard)), whyNotReady(pmCard));
ok("…until it is confirmed", whyNotReady({ ...pmCard, pmOdoOk: "283625" }) === "");
ok("…or corrected", whyNotReady({ ...pmCard, pmOdo: "383625" }) === "");
ok("a blank odometer saves", whyNotReady({ ...pmCard, pmOdo: "" }) === "");
ok("a card that is not a PM is never held for it",
  whyNotReady({ ...pmCard, workTypes: [], pmPrograms: [] }) === "");

console.log(bad ? `\n${bad} failed` : "\nall good");
process.exit(bad ? 1 : 0);
