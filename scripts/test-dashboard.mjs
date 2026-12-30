/* The Shop dashboard's counting rules: each card counts what the page it
   opens lists, and the activity list never carries pay records.
   node scripts/test-dashboard.mjs */
import { shopCounts, activityRow, SHOP_EVENTS, archivedWait } from "../src/dashboardRules.js";

let bad = 0;
const ok = (l, v, d) => { if (!v) bad++; console.log(`${v ? " ok " : " !! "} ${l}${!v && d ? ` — ${d}` : ""}`); };

const NOW = Date.parse("2026-12-11T15:00:00Z");
const ago = (days) => new Date(NOW - days * 86400000).toISOString();

const n = shopCounts({
  now: NOW,
  defects: [
    { state: "open", safety: "unsafe" }, { state: "open", safety: "ok" },
    { state: "claimed", safety: "ok" },                 // still open: not repaired, not closed
    { state: "repaired", repaired_at: ago(3) }, { state: "repaired", repaired_at: ago(30) },
    { state: "repaired", repaired_at: ago(31) },        // archived: waited over 30 days
    { state: "closed" },
  ],
  orders: [
    { state: "open" }, { state: "in progress", hold_reason: "Parts" }, { state: "on hold" },
    { state: "done", completed_at: ago(2) }, { state: "done", completed_at: ago(9) },
    { state: "cancelled" },
  ],
  pmPrograms: [
    { id: "k", name: "15K service", active: true },
    { id: "g", name: "Chassis lube / grease", active: true },
    { id: "d", name: "DOT annual inspection", active: true },
  ],
  pmDue: [
    { program_id: "k", level: "over" }, { program_id: "k", level: "over" },
    { program_id: "k", level: "soon" }, { program_id: "k", level: "ok" },
    /* PM → Due shows the 15K only: these must not reach the card */
    { program_id: "g", level: "over" }, { program_id: "g", level: "over" },
    { program_id: "g", level: "soon" }, { program_id: "d", level: "over" },
  ],
  tires: [
    { id: "s", position: "1L" }, { id: "s2", position: "1R" }, { id: "d", position: "3RO" },
    { id: "d2", position: "4LI" }, { id: "x", position: "1L" },
    { id: "gone", position: "3RI", removed_date: ago(5).slice(0, 10) },
    { id: "old", position: "3RI", removed_date: ago(45).slice(0, 10) },
  ],
  wear: [
    { tire_id: "s", last_depth: 6 },     // steer at its pull depth: counts
    { tire_id: "s2", last_depth: 7 },    // steer above: does not
    { tire_id: "d", last_depth: 4 },     // drive at its pull depth: counts
    { tire_id: "d2", last_depth: 5 },    // drive at 5 is fine; 5 would count on a steer
    { tire_id: "gone", last_depth: 2 },  // pulled already: never counts
    /* x has no reading: not counted, not guessed */
  ],
  settings: { pull_steer_32nds: 6, pull_other_32nds: 4 },
  parts: [{ stock_state: "low" }, { stock_state: "out" }, { stock_state: "ok" },
    { stock_state: "no reorder point" }, { stock_state: "untracked" }],
  onClock: [{}, {}, {}],
});

console.log("── defects ──");
ok("open is not repaired and not closed", n.openDefects === 3, n.openDefects);
ok("major is the unsafe ones among them", n.majorDefects === 1);
ok("waiting on Motive is repaired, not closed, and not archived", n.waitingMotive === 2, n.waitingMotive);
ok("archived after 30 days waiting", archivedWait({ state: "repaired", repairedAt: ago(31) }, NOW)
  && !archivedWait({ state: "repaired", repairedAt: ago(30) }, NOW));
ok("only a repair is archived", !archivedWait({ state: "open", repaired_at: ago(90) }, NOW)
  && !archivedWait({ state: "closed", repaired_at: ago(90) }, NOW));
ok("no repair date, not archived", !archivedWait({ state: "repaired" }, NOW));

console.log("\n── work orders ──");
ok("open is open or in progress — the Work page's own list", n.woOpen === 2, n.woOpen);
ok("on hold is a live order with a hold reason", n.woHold === 1);
ok("done this week, not before", n.woDoneWeek === 1);

console.log("\n── PM, tires, parts, clock ──");
ok("PM over and soon: the 15K service only, as PM → Due shows",
  n.pmOver === 2 && n.pmSoon === 1, `${n.pmOver} over, ${n.pmSoon} soon`);
ok("…and it says which service", n.pmName === "15K service", n.pmName);
ok("grease over and soon: the grease program only, as PM → Due's second board",
  n.greaseOver === 2 && n.greaseSoon === 1 && n.greaseName === "Chassis lube / grease",
  `${n.greaseOver} over, ${n.greaseSoon} soon, ${n.greaseName}`);
ok("…and the 15K never reaches the grease count, nor the DOT either", n.greaseOver + n.pmOver === 4);
const offG = shopCounts({ pmDue: [{ program_id: "g", level: "over" }],
  pmPrograms: [{ id: "g", name: "Chassis lube / grease", active: false }] });
ok("a switched-off grease is not counted, and has no card", offG.greaseOver === 0 && offG.greaseName === null);
const none = shopCounts({ pmDue: [{ program_id: "g", level: "over" }],
  pmPrograms: [{ id: "g", name: "Chassis lube / grease" }] });
ok("no 15K service set up: nothing counted, as the page shows nothing", none.pmOver === 0 && none.pmName === null);
const off = shopCounts({ pmDue: [{ program_id: "k", level: "over" }],
  pmPrograms: [{ id: "k", name: "15K service", active: false }] });
ok("a switched-off 15K is not counted", off.pmOver === 0);
ok("tires at pull: steer at 6, drive at 4", n.tiresAtPull === 2, n.tiresAtPull);
ok("pulled in the last 30 days only", n.tiresPulledMonth === 1);
ok("parts: low and out, the Reorder board's rule", n.partsReorder === 2);
ok("on the clock", n.onClock === 3);
{ const c = [{ mechanic_email: "a@theallen.com", started_at: "2026-12-16T11:02:00Z" },
    { mechanic_email: "Pat.Mech@theallen.com", started_at: "2026-12-16T12:15:00Z" }];
  ok("on the clock since: your own punch, whatever the case of the email",
    shopCounts({ onClock: c, who: "pat.mech@theallen.com" }).meSince === "2026-12-16T12:15:00Z");
  ok("…nobody else's", shopCounts({ onClock: c, who: "sam@theallen.com" }).meSince === null);
  ok("…and nothing when nobody is signed in", shopCounts({ onClock: c }).meSince === null); }

const d2 = shopCounts({ tires: [{ id: "a", position: "1L" }], wear: [{ tire_id: "a", last_depth: 6 }] });
ok("pull depths default to 6 steer / 4 other with no settings", d2.tiresAtPull === 1);
{ const { pmName, greaseName, meSince, ...counts } = shopCounts();
  ok("an empty shop is all zeros, no PM service named, nobody on the clock",
    Object.values(counts).every((v) => v === 0) && pmName === null && greaseName === null && meSince === null); }

console.log("\n── activity ──");
ok("no timecard or punch event is ever asked for",
  !SHOP_EVENTS.some((e) => /timecard|shift|approv|pin/.test(e)), SHOP_EVENTS.join());
ok("the shop's own events are", ["work_order_completed", "defect_closed", "pm_completed",
  "tire_pulled", "part_issued"].every((e) => SHOP_EVENTS.includes(e)));
const r = activityRow({ id: 1, occurred_at: "x", event_type: "work_order_completed",
  summary: "WO done", unit_number: "DT-1", actor_name: "A" });
ok("a row says what kind of work it was", r.kind === "Work order" && r.unit === "DT-1" && r.by === "A");
ok("the Motive write-back has a label", activityRow({ event_type: "defect_resolved_in_motive" }).label === "Updated in Motive");

console.log(bad ? `\n${bad} check(s) FAILED` : "\nAll good");
process.exit(bad ? 1 : 0);
