/* Changing a work order after it is raised — the rules.
   ─────────────────────────────────────────────────────────────────
   src/workOrderEdit.js: what each state lets you do, what an edit
   changed (in words, for the work log), only the changed columns
   written, and what a reopened order goes back to.

     node scripts/test-workorderedit.mjs
*/
import { actionsFor, formOf, whyNotSaveable, changesOf, sayChanges, patchOf,
  reopenState, whyNotCancelled, isClosed, netParts, correctionOf, whyNotFixed } from "../src/workOrderEdit.js";

let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const w = { id: "w1", wo: "WO-26-0199", state: "in progress", title: "15k Mile Service",
  detail: "", priority: "normal", vehId: "v1807", unit: "DT-1807",
  assignedTo: "m1", crew: [{ mechanicId: "m1", name: "Sam" }] };

console.log("── what each state allows ──");
let a = actionsFor(w);
ok("an open job can be edited, staffed, held, cancelled and closed",
  a.edit && a.parts && a.crew && a.hold && a.cancel && a.done && !a.reopen, JSON.stringify(a));
a = actionsFor({ ...w, holdReason: "Waiting on parts" });
ok("a held job offers to come off hold, not to be held again", a.unhold && !a.hold);
a = actionsFor({ ...w, state: "done" });
ok("a done job can be edited and reopened, and its parts put right",
  a.edit && a.reopen && a.parts && a.fixParts && !a.done && !a.cancel && !a.hold && !a.crew,
  JSON.stringify(a));
a = actionsFor({ ...w, state: "cancelled" });
ok("a cancelled job can be reopened", a.reopen && !a.done);
ok("…but takes no parts — nothing was done", !a.parts && !a.fixParts);
ok("done and cancelled are closed", isClosed({ state: "done" }) && isClosed({ state: "cancelled" })
  && !isClosed({ state: "open" }));

console.log("\n── an edit ──");
const f = formOf(w);
ok("the form starts from the order", f.title === "15k Mile Service" && f.unit === "DT-1807");
ok("nothing changed is no change", changesOf(w, f).length === 0);
ok("whitespace is not a change", changesOf(w, { ...f, title: " 15k  Mile Service " }).length === 0);
let ch = changesOf(w, { ...f, title: "15K service + grease", priority: "now",
  vehId: "v1808", unit: "DT-1808" });
ok("three changes found", ch.length === 3, JSON.stringify(ch));
ok("…said in words", sayChanges(ch) ===
  "Title 15k Mile Service → 15K service + grease; Priority Normal → Now; Unit DT-1807 → DT-1808",
  sayChanges(ch));
let p = patchOf(ch, { ...f, title: "15K service + grease", priority: "now", vehId: "v1808", unit: "DT-1808" });
ok("only the changed columns are written",
  JSON.stringify(Object.keys(p).sort()) === JSON.stringify(["priority", "title", "unit_number", "vehicle_id"]),
  JSON.stringify(p));
ch = changesOf(w, { ...f, vehId: "", unit: "" });
ok("taking the unit off is a change", ch.length === 1 && ch[0].to === "no unit");
ok("…written as nulls", patchOf(ch, { vehId: "", unit: "" }).vehicle_id === null);
ok("a blank title is refused", /cannot be blank/.test(whyNotSaveable({ ...f, title: "  " })));
ok("a good form saves", whyNotSaveable(f) === "");
ok("what was done is only editable on a closed order",
  changesOf(w, { ...f, completionNote: "x" }).length === 0
  && changesOf({ ...w, state: "done" }, { ...f, completionNote: "Changed oil" }, { closed: true }).length === 1);
ok("a long note is shortened in the log", /…/.test(sayChanges(changesOf(w, { ...f, detail: "x".repeat(80) }))));

console.log("\n── reopening and cancelling ──");
ok("reopened with somebody on it is in progress", reopenState(w) === "in progress");
ok("reopened with nobody is open", reopenState({ ...w, assignedTo: null, crew: [] }) === "open");
ok("a cancel needs a reason", /why/.test(whyNotCancelled("")) && whyNotCancelled("Truck sold") === "");

console.log("\n── parts after the invoice ──");
const ledger = [
  { id: "t1", partId: "p1", num: "K37-1021", qty: 1, cost: 50.83, who: "Stevie" },
  { id: "t2", partId: "p2", num: "DBL7900", qty: 1, cost: 43.83, who: "Stevie" },
  { id: "t3", partId: "p2", num: "DBL7900", qty: -1, cost: -43.83, who: "Parts" },
  { id: "t4", partId: "p3", num: "DBF6776", qty: 2, cost: 96.28, who: "Stevie" },
  { id: "t5", partId: "p3", num: "DBF6776", qty: -1, cost: -48.14, who: "Parts" },
  { id: "t6", partId: null, num: "WIDGET", qty: 1, cost: null, who: "Stevie" },
];
const net = netParts(ledger);
ok("a part taken back off entirely is gone from the order", !net.some((p) => p.num === "DBL7900"),
  JSON.stringify(net.map((p) => [p.num, p.qty])));
ok("two issued and one returned is one", net.find((p) => p.num === "DBF6776")?.qty === 1);
ok("…costing one", Math.abs(net.find((p) => p.num === "DBF6776").cost - 48.14) < 0.001);
ok("…naming both people who touched it", net.find((p) => p.num === "DBF6776").who === "Stevie, Parts");
ok("a typed part with no catalogue id stays its own line", net.some((p) => p.num === "WIDGET" && p.cost == null));
ok("the total is unchanged by netting",
  Math.abs(net.reduce((a, p) => a + (p.cost || 0), 0) - ledger.reduce((a, l) => a + (l.cost || 0), 0)) < 0.001);
ok("3 down to 1 returns 2", JSON.stringify(correctionOf(3, "1")) === '{"kind":"return","qty":2}');
ok("1 up to 3 issues 2", JSON.stringify(correctionOf(1, 3)) === '{"kind":"issue","qty":2}');
ok("taking it off is down to 0", JSON.stringify(correctionOf(2, 0)) === '{"kind":"return","qty":2}');
ok("no change is nothing", correctionOf(2, 2) === null && correctionOf(2, "") === null && correctionOf(2, -1) === null);
ok("a fix needs a reason", /why/i.test(whyNotFixed(2, 0, "")) && whyNotFixed(2, 0, "Invoice shows DBF6776") === "");

console.log(bad ? `\n${bad} failed` : "\nall good");
process.exit(bad ? 1 : 0);
