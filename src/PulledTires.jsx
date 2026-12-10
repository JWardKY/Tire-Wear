import React, { useState, useMemo } from "react";
import { C, FD, FM } from "./theme.js";
import { fmtDate, nf, toCSV, Btn, Field, SectionLabel, inp, th, td, tdNum, linkBtn } from "./ui.jsx";
import { groupOf, groupsPresent } from "./fleetGroup.js";
import { roleOf } from "./axleRole.js";
import { sayType } from "./retread.js";
import { money } from "./tireCost.js";

const dollars = (v) => money(v, { cents: 0 });
import { pulledRows, tally, summary, csvOf } from "./pullReport.js";

/* ── Pulled tires: why they came off ──────────────────────────────
   Every tire taken off a truck, grouped by the reason written down
   when it came off. Early failures (blew, road hazard, sidewall,
   retread failure) are told apart from tires that finished their job,
   with the tread still on them as money. The logic is in pullReport.js;
   this only draws it. Nothing on this page writes. */

const box = { background: C.card, border: `1px solid ${C.line}`, borderRadius: 8 };
const ROLE_ORDER = ["Steer", "Pusher", "Drive", "Trailer", "Front", "Rear", "Unknown"];

export default function PulledTires({ tires = [], tireStats = {}, byNum = {}, configs = {} }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [group, setGroup] = useState("all");
  const [reason, setReason] = useState("all");
  const [all, setAll] = useState(false);

  const axlesFor = (t) => (configs[byNum[t.veh]?.cfg] || configs.dump12 || {}).axles;
  const opts = {
    stats: tireStats, from, to, group,
    roleOf: (t) => roleOf(t.pos, axlesFor(t)),
    groupOf: (t) => groupOf(byNum[t.veh]?.div),
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo(() => pulledRows(tires, opts), [tires, tireStats, from, to, group, byNum]);
  const shown = reason === "all" ? rows : rows.filter((r) => r.reason === reason);
  const sum = summary(rows);
  const reasons = tally(rows, (r) => r.reason);
  const fails = rows.filter((r) => r.failure);
  const byBrand = tally(shown, (r) => r.brand).slice(0, 12);
  const byRole = tally(shown, (r) => r.role)
    .sort((a, b) => ROLE_ORDER.indexOf(a.name) - ROLE_ORDER.indexOf(b.name));
  const byTruck = tally(shown, (r) => r.veh).slice(0, 12);
  const list = all ? shown : shown.slice(0, 60);

  const groups = groupsPresent(tires.filter((t) => t.offDate).map((t) => byNum[t.veh]?.div));

  const download = () => {
    const blob = new Blob([toCSV(csvOf(shown))], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `pulled-tires${from ? "_" + from : ""}${to ? "_to_" + to : ""}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const chip = (on) => ({
    fontFamily: FD, fontSize: 12.5, fontWeight: 600, letterSpacing: "0.06em",
    textTransform: "uppercase", padding: "6px 12px", cursor: "pointer", borderRadius: 5,
    border: `1px solid ${on ? C.green700 : C.line}`,
    background: on ? C.green700 : "#fff", color: on ? "#fff" : C.muted,
  });

  return (
    <div className="grid gap-4" id="pulled-tires">
      {/* Header and filters */}
      <div style={{ ...box, padding: "12px 16px" }}>
        <div className="flex flex-wrap items-end justify-between" style={{ gap: 12 }}>
          <div>
            <div style={{ fontFamily: FD, fontSize: 22, fontWeight: 700, color: C.green900, lineHeight: 1.1 }}>
              Why tires came off
            </div>
            <div style={{ fontSize: 12.5, color: C.muted, marginTop: 2 }}>
              Every tire pulled from a truck, by the reason written down when it came off.
            </div>
          </div>
          <div className="flex flex-wrap items-end" style={{ gap: 8 }}>
            <Field label="From">
              <input type="date" value={from} max={to || undefined} aria-label="From"
                onChange={(e) => setFrom(e.target.value)} style={{ ...inp, width: 150 }} />
            </Field>
            <Field label="To">
              <input type="date" value={to} min={from || undefined} aria-label="To"
                onChange={(e) => setTo(e.target.value)} style={{ ...inp, width: 150 }} />
            </Field>
            {(from || to) && <Btn tone="ghost" onClick={() => { setFrom(""); setTo(""); }}>All dates</Btn>}
            <Btn tone="ghost" onClick={download} disabled={!shown.length}>CSV</Btn>
          </div>
        </div>
        {groups.length > 1 && (
          <div className="flex flex-wrap" style={{ gap: 4, marginTop: 10 }}>
            <button type="button" style={chip(group === "all")} onClick={() => setGroup("all")}>All fleets</button>
            {groups.map((g) => (
              <button type="button" key={g.key} title={g.blurb} style={chip(group === g.key)}
                onClick={() => setGroup(g.key)}>{g.label}</button>
            ))}
          </div>
        )}
      </div>

      {!rows.length ? (
        <div style={{ ...box, padding: 22, fontSize: 13.5, color: C.muted }}>
          No tires came off {group === "all" ? "" : "this fleet "}{from || to ? "in that range" : "yet"}.
        </div>
      ) : (
        <>
          {/* The figures */}
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))" }}>
            <Fig label="Tires pulled" value={nf(sum.total)} sub={`off ${sum.trucks} truck${sum.trucks === 1 ? "" : "s"}`} />
            <Fig label="Early failures" value={nf(sum.failures)} tone={sum.failures ? C.pull : C.ink}
              sub={`${sum.failurePct}% of pulls — blew, hazard, sidewall, cap`} />
            <Fig label="Tread thrown away" value={dollars(sum.lost)} tone={sum.lost ? C.pull : C.ink}
              sub={sum.lostMissing
                ? `${sum.lostCounted} of ${sum.failures} failures priced`
                : "on the early failures"} />
            <Fig label="No reason written" value={nf(sum.notRecorded)}
              tone={sum.notRecorded ? C.watch : C.ink} sub="pulled with the reason blank" />
          </div>

          {/* By reason: the heart of it. Tap a reason to narrow the rest. */}
          <div style={{ ...box, overflow: "hidden" }}>
            <div style={{ padding: "11px 16px", borderBottom: `1px solid ${C.lineSoft}` }}
              className="flex flex-wrap items-baseline justify-between">
              <SectionLabel noMargin>By reason</SectionLabel>
              <span style={{ fontSize: 12, color: C.muted }}>Tap a reason to see only those tires</span>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 720 }}>
                <thead><tr>
                  {["Reason", "Tires", "Share", "", "Retreads", "Avg miles run", "Avg last tread", "Tread thrown away"]
                    .map((h, i) => <th key={i} style={{ ...th, textAlign: i === 0 || i === 3 ? "left" : "right" }}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {reasons.map((g) => {
                    const on = reason === g.name;
                    return (
                      <tr key={g.name} style={{ borderTop: `1px solid ${C.lineSoft}`,
                        background: on ? "#eef5ef" : undefined }}>
                        <td style={td}>
                          <button type="button" onClick={() => setReason(on ? "all" : g.name)}
                            style={{ ...linkBtn, fontWeight: 700, padding: 0, textAlign: "left",
                              color: g.failure ? C.pull : C.green700, textDecoration: "underline" }}>
                            {g.name}
                          </button>
                          {g.failure && <span style={{ fontSize: 11, color: C.pull, marginLeft: 6,
                            fontFamily: FD, letterSpacing: "0.06em", textTransform: "uppercase" }}>early</span>}
                        </td>
                        <td style={{ ...td, ...tdNum, fontWeight: 700 }}>{g.n}</td>
                        <td style={{ ...td, ...tdNum, color: C.muted }}>{g.pct}%</td>
                        <td style={{ ...td, width: 160 }}>
                          <div style={{ height: 10, borderRadius: 3, background: C.lineSoft }}>
                            <div style={{ width: `${Math.max(2, g.pct)}%`, height: 10, borderRadius: 3,
                              background: g.failure ? C.pull : C.green600 }} />
                          </div>
                        </td>
                        <td style={{ ...td, ...tdNum, color: C.muted }}>{g.retreads}</td>
                        <td style={{ ...td, ...tdNum }}>{g.avgMiles == null ? "—" : nf(g.avgMiles)}</td>
                        <td style={{ ...td, ...tdNum }}>{g.avgLeft == null ? "—" : `${nf(g.avgLeft, 1)}/32`}</td>
                        <td style={{ ...td, ...tdNum, color: g.lost ? C.pull : C.muted }}>
                          {g.failure ? (g.lost ? dollars(g.lost) : "—") : ""}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {reason !== "all" && (
              <div style={{ padding: "8px 16px", fontSize: 12.5, color: C.muted, borderTop: `1px solid ${C.lineSoft}` }}>
                Showing only <b>{reason}</b> below.{" "}
                <button type="button" onClick={() => setReason("all")} style={{ ...linkBtn, padding: 0 }}>
                  Show every reason
                </button>
              </div>
            )}
          </div>

          {/* Where it is happening */}
          <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(300px,1fr))" }}>
            <Breakdown title="By axle" rows={byRole} />
            <Breakdown title="By brand" rows={byBrand} />
            <Breakdown title="By truck" rows={byTruck} note="The trucks pulling the most tires" />
          </div>

          {/* Every tire */}
          <div style={{ ...box, overflow: "hidden" }}>
            <div style={{ padding: "11px 16px", borderBottom: `1px solid ${C.lineSoft}` }}
              className="flex flex-wrap items-baseline justify-between">
              <SectionLabel noMargin>
                Every tire pulled{reason === "all" ? "" : ` — ${reason}`} ({shown.length})
              </SectionLabel>
              {fails.length > 0 && reason === "all" && (
                <span style={{ fontSize: 12, color: C.muted }}>Early failures are marked in red</span>
              )}
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 940 }}>
                <thead><tr>
                  {["Date off", "Truck", "Pos", "Tire", "Type", "Reason", "Miles run", "Last tread", "Thrown away", "Notes"]
                    .map((h, i) => <th key={h} style={{ ...th, textAlign: i >= 6 && i <= 8 ? "right" : "left" }}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.id} style={{ borderTop: `1px solid ${C.lineSoft}` }}>
                      <td style={{ ...td, whiteSpace: "nowrap" }}>{fmtDate(r.date)}</td>
                      <td style={{ ...td, fontFamily: FM, fontWeight: 600 }}>{r.veh}</td>
                      <td style={{ ...td, fontFamily: FM }}>{r.pos}</td>
                      <td style={td}>{r.brand}{r.model ? ` ${r.model}` : ""}</td>
                      <td style={{ ...td, color: C.muted, whiteSpace: "nowrap" }}>{sayType(r.type, r.caps)}</td>
                      <td style={{ ...td, fontWeight: r.failure ? 700 : 400,
                        color: r.failure ? C.pull : r.reason === "Not recorded" ? C.watch : C.ink }}>{r.reason}</td>
                      <td style={{ ...td, ...tdNum }}>{r.miles == null ? "—" : nf(r.miles)}</td>
                      <td style={{ ...td, ...tdNum }}>{r.left == null ? "—" : `${nf(r.left, 1)}/32`}</td>
                      <td style={{ ...td, ...tdNum, color: r.lost ? C.pull : C.muted }}>
                        {r.lost == null ? "—" : dollars(r.lost)}
                      </td>
                      <td style={{ ...td, fontSize: 12.5, color: C.muted, maxWidth: 260 }}>{r.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {shown.length > list.length && (
              <div style={{ padding: "8px 16px" }}>
                <button type="button" onClick={() => setAll(true)} style={{ ...linkBtn, padding: 0 }}>
                  Show all {shown.length}
                </button>
              </div>
            )}
          </div>

          <div style={{ fontSize: 12, color: C.muted, lineHeight: 1.6, maxWidth: 820 }}>
            <b>Tread thrown away</b> is worked out on early failures only: the tire's price times
            the share of its usable tread (from the depth it went on at down to its pull depth)
            that its last reading says was still there. A tire with no price, no mount depth or no
            reading is left out of that figure and counted as unpriced above.
          </div>
        </>
      )}
    </div>
  );
}

function Fig({ label, value, sub, tone = C.ink }) {
  return (
    <div style={{ ...box, padding: "12px 14px" }}>
      <div style={{ fontFamily: FD, fontSize: 11.5, fontWeight: 600, letterSpacing: "0.1em",
        textTransform: "uppercase", color: C.muted }}>{label}</div>
      <div style={{ fontFamily: FD, fontSize: 28, fontWeight: 700, color: tone, lineHeight: 1.15 }}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: C.muted }}>{sub}</div>}
    </div>
  );
}

function Breakdown({ title, rows, note }) {
  const top = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div style={{ ...box, padding: "12px 16px" }}>
      <SectionLabel>{title}</SectionLabel>
      {note && <div style={{ fontSize: 12, color: C.muted, marginTop: -4, marginBottom: 8 }}>{note}</div>}
      {!rows.length ? <div style={{ fontSize: 13, color: C.muted }}>Nothing here.</div> : (
        <div className="grid" style={{ gap: 7 }}>
          {rows.map((r) => (
            <div key={r.name}>
              <div className="flex justify-between" style={{ fontSize: 13 }}>
                <span style={{ fontWeight: 600 }}>{r.name}</span>
                <span style={{ fontFamily: FM, color: C.muted }}>
                  {r.n} pulled{r.failures ? <span style={{ color: C.pull }}> · {r.failures} early</span> : ""}
                </span>
              </div>
              <div style={{ position: "relative", height: 8, borderRadius: 3, background: C.lineSoft, marginTop: 3 }}>
                <div style={{ width: `${(r.n / top) * 100}%`, height: 8, borderRadius: 3, background: C.green600 }} />
                <div style={{ position: "absolute", left: 0, top: 0, width: `${(r.failures / top) * 100}%`,
                  height: 8, borderRadius: 3, background: C.pull }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
