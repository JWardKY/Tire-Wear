/* Telling Motive a defect was repaired — the safeguards.
   ─────────────────────────────────────────────────────────────────
   What goes back to Motive is a mechanic's sign-off on a DOT inspection
   record, so this checks the fences rather than the happy path:

   - Only repairs recorded after the write-back was switched on
     (MOTIVE_WRITEBACK_FROM). Nothing at all without that date.
   - A repair recorded under an email goes out under the mechanic's name.
     An email that matches nobody is refused, not written as a name.
   - A defect already resolved in Motive by hand is never overwritten.
   - A repair is only counted as sent once Motive reads back repaired.

   runResolve is driven end to end with an in-memory database and a fake
   Motive behind fetch. Needs no key.

     node scripts/test-writeback.mjs
*/
import { whoRepaired, pickPending, planResolve as planResolve0, checkAgainstMotive, confirmAgainstMotive,
  partsStatus, closableAfterSend } from "../netlify/functions/lib/motive.mjs";
import { runResolve, fromOf } from "../netlify/functions/lib/resolve.mjs";
import { makeChecks, report } from "./_testkit.mjs";

const { state, is, truthy } = makeChecks();
const planResolve = (p, o = {}) => planResolve0(p, { haul: new Set(["DT-1", "DT-2"]), ...o });

const ROSTER = [
  { name: "Alex Testmech", email: "alex_testmech@theallen.com", motive_user_id: 111 },
  { name: "Sam Wrenchly", email: null, motive_user_id: 222 },
  { name: "Dylan Testa", email: null, motive_user_id: null },
];

console.log("── who a repair is credited to ──");
is(JSON.stringify(whoRepaired("Alex Testmech", ROSTER)), '{"name":"Alex Testmech","motiveId":111}', "a name on file, with its Motive id");
is(whoRepaired("alex_testmech@theallen.com", ROSTER)?.name, "Alex Testmech", "an email on file becomes the mechanic's name");
is(whoRepaired("sam_wrenchly@theallen.com", ROSTER)?.motiveId, 222, "an email that spells exactly one mechanic's name is that mechanic");
is(whoRepaired("stranger@theallen.com", ROSTER), null, "an email that matches nobody is refused");
is(whoRepaired("dillon_testa@theallen.com", ROSTER), null, "Dillon is not Dylan: exact matches only");
is(whoRepaired("Pat Notonfile", ROSTER)?.motiveId, null, "a name nobody has mapped goes out as the name, with no id invented");
is(whoRepaired("", ROSTER), null, "nobody is nobody");

const pend = (over = {}) => ({
  linkId: "l1", logId: 900, partId: 9001, reportId: null, unit: "DT-1",
  reportedOn: "2026-12-01", motiveVehicleId: 7, defectKey: "motive:900:9001",
  category: "Other", state: "repaired", source: "motive", want: "repaired",
  repairedBy: "Alex Testmech", repairNote: "", sentBy: null, ...over,
});
{
  const p = planResolve([pend({ repairedBy: "alex_testmech@theallen.com" })], { roster: ROSTER });
  const st = p.calls[0]?.defect_statuses[0];
  is(st?.mechanic_name, "Alex Testmech", "the DVIR gets the name, not the email");
  is(st?.resolver_id, 111, "…and that mechanic's Motive id, as resolver_id");
  is(p.calls[0]?.links[0]?.by, "Alex Testmech", "…and the name is what is kept as having signed it");
  const q = planResolve([pend({ repairedBy: "stranger@theallen.com" })], { roster: ROSTER });
  is(q.calls.length, 0, "an email that matches nobody is not sent");
  truthy(/matches no mechanic/.test(q.skipped[0]?.why || ""), "…and the dry run says why");
}

{
  const q = planResolve0([pend()], { roster: ROSTER });
  is(q.calls.length, 0, "with no Haul Division list, nothing is sent at all");
  const r = planResolve([pend({ unit: "HT-746" })], { roster: ROSTER });
  is(r.calls.length, 0, "a truck outside the Haul Division is never sent");
}

console.log("\n── only repairs after the switch ──");
{
  const FROM = "2026-12-05T00:00:00.000Z";
  const D = new Map([
    ["old", { id: "old", source: "motive", state: "repaired", repaired_at: "2026-12-04T23:59:00Z" }],
    ["new", { id: "new", source: "motive", state: "repaired", repaired_at: "2026-12-05T08:00:00Z" }],
    ["nodate", { id: "nodate", source: "motive", state: "repaired", repaired_at: null }],
    ["reopened", { id: "reopened", source: "motive", state: "open", repaired_at: null }],
  ]);
  const L = [
    { id: "a", defect_id: "old", sent_status: null, attempts: 0 },
    { id: "b", defect_id: "new", sent_status: null, attempts: 0 },
    { id: "c", defect_id: "nodate", sent_status: null, attempts: 0 },
    { id: "d", defect_id: "reopened", sent_status: "repaired", attempts: 0 },
  ];
  const got = pickPending(L, D, { from: FROM });
  is(got.map((x) => x.link.id).sort().join(","), "b,d", "a repair after the switch goes; one before it does not");
  is(got.heldBack, 2, "the ones held back are counted, a repair with no time among them");
  truthy(got.some((x) => x.link.id === "d" && x.want === "open"),
    "a repair we already sent that the shop reopened is still corrected, whatever its date");
  is(pickPending(L, D).length, 4, "without a date the picking is as it always was");
  is(fromOf("garbage"), null, "a date that is not a date is no date");
  is(fromOf("2026-12-05T00:00:00Z"), FROM, "a real one is kept");
}

{
  const D = new Map([["d", { id: "d", source: "motive", state: "repaired", repaired_at: "2026-12-05T08:00:00Z" }]]);
  const NOW = Date.parse("2026-12-06T05:10:00Z");
  const fresh = [{ id: "a", defect_id: "d", sent_status: null, attempts: 1, last_tried_at: "2026-12-06T05:00:30Z" }];
  const stale = [{ id: "a", defect_id: "d", sent_status: null, attempts: 1, last_tried_at: "2026-12-06T04:00:00Z" }];
  is(pickPending(fresh, D, { now: NOW, quietMs: 30 * 60000 }).length, 0,
    "a link tried ten minutes ago is left for the next run — a re-started run cannot burn its attempts");
  is(pickPending(stale, D, { now: NOW, quietMs: 30 * 60000 }).length, 1, "…one tried an hour ago goes again");
}

console.log("\n── what Motive already holds ──");
const REPORT = (parts) => ({ id: 555, log_id: 900, inspected_parts: parts });
{
  const call = planResolve([
    pend({ linkId: "a", partId: 1 }), pend({ linkId: "b", partId: 2 }), pend({ linkId: "c", partId: 3 }),
  ], { roster: ROSTER }).calls[0];
  const st = partsStatus(REPORT([
    { id: 1, status: "open" },
    { id: 2, status: "repaired", mechanic_details: { mechanic_name: "Real Mechanic" } },
  ]));
  const { send, already, missing } = checkAgainstMotive(call, st);
  is(send.defect_statuses[0]?.resolved_defects.join(","), "1", "only the part Motive still holds open is sent");
  is(already.map((l) => l.id).join(), "b", "one resolved there by hand is left alone");
  is(already[0]?.motiveBy, "Real Mechanic", "…and who signed it there is kept");
  is(missing.map((l) => l.id).join(), "c", "a part that is not on the report is never sent");
  const back = confirmAgainstMotive(send.links, partsStatus(REPORT([{ id: 1, status: "open" }])));
  is(back.ok.length, 0, "a part that reads back open was not repaired, whatever Motive answered");
  is(confirmAgainstMotive(send.links, partsStatus(REPORT([{ id: 1, status: "repaired" }]))).ok.length, 1,
    "one that reads back repaired was");
}

console.log("\n── closing here once Motive has it ──");
{
  const D = new Map([
    ["all", { id: "all", state: "repaired" }],
    ["half", { id: "half", state: "repaired" }],
    ["reopened", { id: "reopened", state: "open" }],
    ["none", { id: "none", state: "repaired" }],
  ]);
  const L = [
    { defect_id: "all", sent_status: "repaired" }, { defect_id: "all", sent_status: "no_repair_needed" },
    { defect_id: "half", sent_status: "repaired" }, { defect_id: "half", sent_status: null },
    { defect_id: "reopened", sent_status: "repaired" },
  ];
  const got = closableAfterSend(L, D).map((d) => d.id);
  is(got.join(), "all", "only a repaired defect confirmed on every one of its DVIRs closes");
  truthy(!got.includes("half"), "…one with a DVIR Motive has not confirmed stays waiting");
  truthy(!got.includes("reopened"), "…one the shop put back on the queue does not close");
  truthy(!got.includes("none"), "…and one with no DVIRs at all is not closed on no evidence");
}

/* ── end to end, against a fake database and a fake Motive ── */

function fakeDb(tables) {
  const writes = [];
  class Q {
    constructor(t) { this.t = t; this.op = "select"; this.filters = []; }
    select() { return this; }
    lt(c, v) { this.filters.push((r) => (r[c] ?? 0) < v); return this; }
    neq(c, v) { this.filters.push((r) => r[c] !== v); return this; }
    eq(c, v) { this.filters.push((r) => r[c] === v); return this; }
    in(c, vs) { this.filters.push((r) => vs.includes(r[c])); return this; }
    order() { return this; }
    limit() { return this; }
    update(patch) { this.op = "update"; this.patch = patch; return this; }
    insert(row) { this.op = "insert"; this.row = row; return this; }
    then(res, rej) {
      try {
        const rows = tables[this.t] || (tables[this.t] = []);
        if (this.op === "insert") { rows.push(this.row); writes.push({ t: this.t, insert: this.row }); return res({ error: null }); }
        const hit = rows.filter((r) => this.filters.every((f) => f(r)));
        if (this.op === "update") {
          hit.forEach((r) => Object.assign(r, this.patch));
          writes.push({ t: this.t, update: this.patch, n: hit.length });
          return res({ error: null });
        }
        return res({ data: hit.map((r) => ({ ...r })), error: null });
      } catch (e) { return rej(e); }
    }
  }
  return { db: { from: (t) => new Q(t) }, writes };
}

function fakeMotive(reports, { ignorePuts = new Set() } = {}) {
  const puts = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(String(url));
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    if ((opts.method || "GET") === "PUT") {
      const id = Number(u.pathname.split("/").pop());
      const body = JSON.parse(opts.body);
      puts.push({ id, body });
      const r = reports.find((x) => x.id === id);
      if (!r) return json({ error: "not found" }, 404);
      /* What the real Motive answered on 12/05: a wrapped body is not
         read at all, and a flat one needs the report's time and a
         mechanic_signed_at on every entry. */
      if (body.inspection_report) return json({ error_message: "time is missing" }, 400);
      const missing = [!body.time && "time is missing",
        [].concat(body.defect_statuses || []).some((st) => !st.mechanic_signed_at)
          && "defect_statuses[mechanic_signed_at] is missing"].filter(Boolean);
      if (missing.length) return json({ error_message: missing.join(", ") }, 400);
      /* And what it answered on 12/06 to an entry carrying mechanic_id. */
      const KEYS = new Set(["status", "mechanic_note", "resolver_id", "mechanic_name", "mechanic_signed_at",
        "resolved_defects", "external_resolver_id"]);
      /* And as the live backlog showed: one object is taken, a list is
         "defect_statuses is invalid" whatever is in it. */
      const st0 = body.defect_statuses;
      if (Array.isArray(st0) || !st0 || Object.keys(st0).some((k) => !KEYS.has(k))) {
        return json({ error_message: "defect_statuses is invalid" }, 400);
      }
      if (!ignorePuts.has(id)) {
        for (const st of [body.defect_statuses]) {
          for (const pid of st.resolved_defects) {
            const part = r.inspected_parts.find((p) => p.id === pid);
            if (part) { part.status = st.status; part.mechanic_details = { mechanic_name: st.mechanic_name }; }
          }
        }
      }
      return json({ ok: true });
    }
    const day = u.searchParams.get("start_date");
    return json({ inspection_reports: reports.filter((r) => r.date === day).map((r) => ({ inspection_report: r })) });
  };
  return puts;
}

const FROM = "2026-12-05T00:00:00.000Z";
function world() {
  const tables = {
    tw_mechanics: ROSTER.map((m) => ({ ...m })),
    tw_vehicles: [{ number: "DT-1", motive_vehicle_id: 7, motive_haul: true },
                  { number: "DT-2", motive_vehicle_id: 8, motive_haul: true }],
    tw_defects: [
      { id: "d-new", defect_key: "motive:900:1", state: "repaired", source: "motive",
        repaired_by: "alex_testmech@theallen.com", repaired_at: "2026-12-05T09:00:00Z", repair_note: "Patched", category: "Tires" },
      { id: "d-hand", defect_key: "motive:900:2", state: "repaired", source: "motive",
        repaired_by: "Sam Wrenchly", repaired_at: "2026-12-05T09:05:00Z", repair_note: "", category: "Lights" },
      { id: "d-old", defect_key: "motive:900:3", state: "repaired", source: "motive",
        repaired_by: "Sam Wrenchly", repaired_at: "2026-11-20T09:00:00Z", repair_note: "", category: "Body" },
      { id: "d-ignored", defect_key: "motive:901:4", state: "repaired", source: "motive",
        repaired_by: "Sam Wrenchly", repaired_at: "2026-12-05T10:00:00Z", repair_note: "", category: "Mirrors" },
    ],
    tw_defect_dvirs: [
      { id: "L1", defect_id: "d-new", log_id: 900, part_id: 1, report_id: null, unit_number: "DT-1", reported_on: "2026-12-01", attempts: 0, sent_status: null, sent_by: null },
      { id: "L2", defect_id: "d-hand", log_id: 900, part_id: 2, report_id: null, unit_number: "DT-1", reported_on: "2026-12-01", attempts: 0, sent_status: null, sent_by: null },
      { id: "L3", defect_id: "d-old", log_id: 900, part_id: 3, report_id: null, unit_number: "DT-1", reported_on: "2026-12-01", attempts: 0, sent_status: null, sent_by: null },
      { id: "L4", defect_id: "d-ignored", log_id: 901, part_id: 4, report_id: null, unit_number: "DT-2", reported_on: "2026-12-02", attempts: 0, sent_status: null, sent_by: null },
    ],
    tw_work_log: [],
  };
  const reports = [
    /* The post-trip on the same log, listed first: the defects are not on it. */
    { id: 554, log_id: 900, date: "2026-12-01", time: "2026-12-01T22:40:00Z", inspected_parts: [
      { id: 98, status: "good" }, { id: 99, status: "good" },
    ] },
    { id: 555, log_id: 900, date: "2026-12-01", time: "2026-12-01T11:02:00Z", inspected_parts: [
      { id: 1, status: "open" },
      { id: 2, status: "repaired", mechanic_details: { mechanic_name: "Real Mechanic" } },
      { id: 3, status: "open" },
    ] },
    { id: 666, log_id: 901, date: "2026-12-02", time: "2026-12-02T10:40:00Z", inspected_parts: [{ id: 4, status: "open" }] },
  ];
  return { tables, reports };
}
const link = (tables, id) => tables.tw_defect_dvirs.find((l) => l.id === id);

console.log("\n── the switch ──");
{
  const { tables, reports } = world();
  const puts = fakeMotive(reports);
  const { db } = fakeDb(tables);
  const r = await runResolve({ motiveKey: "k", enabled: true, from: null, db }, { write: true });
  truthy(/MOTIVE_WRITEBACK_FROM/.test(r.refused || ""), "switched on without a from-date, it refuses", JSON.stringify(r.refused));
  is(puts.length, 0, "…and sends nothing");
  const off = await runResolve({ motiveKey: "k", enabled: false, from: FROM, db }, { write: true });
  truthy(off.dryRun && puts.length === 0, "switched off, it sends nothing either");
  is(off.heldBack, 1, "the dry run says how many old repairs are held back");
}

console.log("\n── a run ──");
{
  const { tables, reports } = world();
  const puts = fakeMotive(reports, { ignorePuts: new Set([666]) });
  const { db } = fakeDb(tables);
  const r = await runResolve({ motiveKey: "k", enabled: true, from: FROM, db }, { write: true });
  is(puts.filter((p) => p.id === 554).length, 0,
    "nothing is sent to the other report on the same log — the post-trip the defect is not on");
  const to555 = puts.filter((p) => p.id === 555);
  is(to555.length, 1, "one update to the report with the new repair on it — the first form Motive takes");
  truthy(!Array.isArray(to555[0]?.body.defect_statuses), "…sent as one entry, the way Motive takes it");
  is(to555[0]?.body.time, "2026-12-01T11:02:00Z", "it carries the report's own inspection time, unchanged");
  const sent = [].concat((to555[0]?.body || {}).defect_statuses || []);
  is(sent[0]?.mechanic_signed_at, "2026-12-05T09:00:00.000Z", "…and when the mechanic recorded the repair");
  is(sent.flatMap((s) => s.resolved_defects).join(","), "1",
    "it carries only the new repair — not the one resolved by hand, not the old one");
  is(sent[0]?.mechanic_name, "Alex Testmech", "under the mechanic's name, not his email");
  is(sent[0]?.resolver_id, 111, "…with his Motive id, as resolver_id");
  is(sent[0]?.mechanic_note, "Patched", "…and what he wrote");
  is(link(tables, "L1").sent_status, "repaired", "the new repair, read back as repaired, is recorded as sent");
  is(link(tables, "L1").report_id, 555, "…against the report it was sent to");
  is(reports.find((r) => r.id === 555).inspected_parts[1].mechanic_details.mechanic_name, "Real Mechanic",
    "the one resolved by hand in Motive still carries the real mechanic's name");
  is(link(tables, "L2").sent_by, "Real Mechanic", "…and is recorded here as done, by them");
  is(link(tables, "L3").sent_status, null, "the old repair is untouched");
  is(reports.find((r) => r.id === 555).inspected_parts[2].status, "open", "…and still open in Motive");
  is(link(tables, "L4").sent_status, null, "an update Motive answered 200 to but did not apply is NOT recorded as sent");
  is(link(tables, "L4").attempts, 1, "…it counts an attempt");
  truthy(/still shows 4: open/.test(link(tables, "L4").last_error || ""), "…saying what Motive still shows");
  is(r.updated, 1, "one report updated");
  const sentLog = tables.tw_work_log.filter((l) => l.event_type === "defect_resolved_in_motive");
  is(sentLog.length, 1, "the work log says so, once");
  truthy(/1 marked repaired/.test(sentLog[0]?.summary || ""), "…for the one repair that went");

  const def = (id) => tables.tw_defects.find((d) => d.id === id);
  is(def("d-new").state, "closed", "the repair Motive now shows on every DVIR closes here");
  truthy(!!def("d-new").closed_at, "…with a time");
  is(def("d-hand").state, "closed", "…as does the one already resolved by hand in Motive");
  is(def("d-ignored").state, "repaired", "one Motive did not take stays waiting");
  is(def("d-old").state, "repaired", "an old one never sent stays waiting");
  is(r.closed, 2, "the run says two closed");
  truthy(tables.tw_work_log.some((l) => l.event_type === "defect_closed" && /every DVIR/.test(l.summary)),
    "…and the work log says why");

  const again = await runResolve({ motiveKey: "k", enabled: true, from: FROM, db }, { write: true });
  is(puts.filter((p) => p.id === 555).length, 1, "run again, the repair already sent is not sent again");
  is(again.heldBack, 1, "…and the old one is still held back");
}

report(state, true);
