import React, { useState, useMemo } from "react";
import { C, FD, FM } from "./theme.js";
import { fmtDate, nf, toCSV, todayISO, Btn, SectionLabel, inp } from "./ui.jsx";
import { groupOf, groupsPresent } from "./fleetGroup.js";
import { truckRows, readSummary, readsCsv } from "./readReport.js";

/* ── Tires → Tread readings ───────────────────────────────────────
   When each truck's tires were last read, newest first. Tap a truck for
   every check on it: the day, the tires read and their depths, and who
   read them. The arithmetic is in readReport.js. */

const box = { background: C.card, border: `1px solid ${C.line}`, borderRadius: 8 };
const TONE = { fresh: C.good, due: C.watch, late: C.pull, never: C.muted };

/* 15 not 15.0; a half 32nd still shows. */
const depth = (d) => (Number.isInteger(Number(d)) ? String(Number(d)) : Number(d).toFixed(1));
const ago = (n) => (n == null ? "never read" : n === 0 ? "today" : n === 1 ? "yesterday" : `${nf(n)} days ago`);

export default function TreadReadings({ fleet = [], tires = [], readings = [] }) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("all");
  const [band, setBand] = useState("all");
  const [open, setOpen] = useState(null);
  const today = todayISO();

  const all = useMemo(() => truckRows(fleet, tires, readings, { today, q, group, groupOf }),
    [fleet, tires, readings, today, q, group]);
  const sum = readSummary(all);
  const rows = band === "all" ? all : all.filter((r) => r.band === band);
  const groups = groupsPresent(fleet.map((v) => v.div));

  const download = () => {
    const blob = new Blob([toCSV(readsCsv(rows))], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `tread-readings_${today}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const chip = (on) => ({
    fontFamily: FD, fontSize: 12.5, fontWeight: 600, letterSpacing: "0.06em", minHeight: 44,
    textTransform: "uppercase", padding: "6px 12px", cursor: "pointer", borderRadius: 5,
    border: `1px solid ${on ? C.green700 : C.line}`,
    background: on ? C.green700 : "#fff", color: on ? "#fff" : C.muted,
  });

  return (
    <div className="grid gap-4" id="tread-readings">
      <div style={{ ...box, padding: "12px 16px" }}>
        <div className="flex flex-wrap items-end justify-between" style={{ gap: 12 }}>
          <div>
            <div style={{ fontFamily: FD, fontSize: 22, fontWeight: 700, color: C.green900, lineHeight: 1.1 }}>
              When tires were last read
            </div>
            <div style={{ fontSize: 12.5, color: C.muted, marginTop: 2 }}>
              Every truck, most recent tread check first. Tap a truck to see each check on it.
            </div>
          </div>
          <div className="flex flex-wrap items-end" style={{ gap: 8 }}>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a truck"
              aria-label="Find a truck" className="phone-full" style={{ ...inp, width: 180 }} />
            <Btn tone="ghost" onClick={download} disabled={!rows.length}>CSV</Btn>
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

      {/* The four counts. Each one filters the list below. */}
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))" }}>
        {[["fresh", "read in the last 30 days", sum.fresh],
          ["due", "last read 31 to 60 days ago", sum.due],
          ["late", "last read over 60 days ago", sum.late],
          ["never", "never read", sum.never]].map(([k, label, n]) => {
          const on = band === k;
          return (
            <button type="button" key={k} data-band={k} onClick={() => setBand(on ? "all" : k)}
              aria-pressed={on}
              style={{ ...box, textAlign: "left", cursor: "pointer", padding: "12px 14px", minHeight: 44,
                borderLeft: `4px solid ${TONE[k]}`, outline: on ? `2px solid ${C.green700}` : "none" }}>
              <div style={{ fontFamily: FD, fontSize: 28, fontWeight: 700, color: n ? TONE[k] : C.muted, lineHeight: 1 }}>
                {nf(n)}
              </div>
              <div style={{ fontSize: 12.5, color: C.muted, marginTop: 4 }}>
                {n === 1 ? "truck" : "trucks"} {label}
              </div>
            </button>
          );
        })}
      </div>

      <div style={{ ...box, overflow: "hidden" }}>
        <div style={{ padding: "11px 16px", borderBottom: `1px solid ${C.lineSoft}` }}
          className="flex flex-wrap items-baseline justify-between">
          <SectionLabel noMargin>
            {band === "all" ? `Every truck (${rows.length})` : `${rows.length} of ${sum.trucks} trucks`}
          </SectionLabel>
          {band !== "all" && (
            <button type="button" onClick={() => setBand("all")}
              style={{ background: "none", border: "none", color: C.green700, textDecoration: "underline",
                cursor: "pointer", fontSize: 13, minHeight: 44 }}>Show every truck</button>
          )}
        </div>
        {!rows.length ? (
          <div style={{ padding: 22, fontSize: 13.5, color: C.muted }}>
            {q ? "No truck matches that." : "No trucks here."}
          </div>
        ) : rows.map((r) => (
          <TruckLine key={r.veh} r={r} open={open === r.veh}
            onToggle={() => setOpen(open === r.veh ? null : r.veh)} />
        ))}
      </div>
    </div>
  );
}

function TruckLine({ r, open, onToggle }) {
  const tone = TONE[r.band];
  const last = r.last;
  return (
    <div data-truck={r.veh} style={{ borderTop: `1px solid ${C.lineSoft}` }}>
      <button type="button" onClick={onToggle} aria-expanded={open}
        style={{ width: "100%", textAlign: "left", background: open ? "#f3f7f4" : "#fff", border: "none",
          borderLeft: `4px solid ${tone}`, cursor: "pointer", padding: "10px 14px", minHeight: 56 }}>
        <div className="flex flex-wrap items-baseline" style={{ gap: "4px 16px" }}>
          <span style={{ fontFamily: FM, fontSize: 16, fontWeight: 700, color: C.ink, minWidth: 84 }}>
            {open ? "▾" : "▸"} {r.veh}
          </span>
          <span style={{ fontSize: 14, fontWeight: 700, color: tone, minWidth: 150 }}>
            {last ? `${fmtDate(last.date)} · ${ago(r.days)}` : "Never read"}
          </span>
          {last && (
            <>
              <span style={{ fontSize: 13, color: C.muted, minWidth: 110 }}>
                {last.count}{r.onTruck ? ` of ${r.onTruck}` : ""} tire{(r.onTruck || last.count) === 1 ? "" : "s"} read
              </span>
              <span style={{ fontSize: 13, color: C.muted, minWidth: 120 }}>
                {last.by.length ? `by ${last.by.join(", ")}` : "reader not recorded"}
              </span>
              {last.low && (
                <span style={{ fontFamily: FM, fontSize: 13, color: C.muted }}>
                  lowest {depth(last.low.d)}/32 at {last.low.pos}
                </span>
              )}
            </>
          )}
          {!last && r.onTruck > 0 && (
            <span style={{ fontSize: 13, color: C.muted }}>{r.onTruck} tires on it, no readings yet</span>
          )}
        </div>
      </button>
      {open && (
        <div style={{ padding: "4px 14px 14px 18px", background: "#f3f7f4" }}>
          {!r.checks.length ? (
            <div style={{ fontSize: 13, color: C.muted, padding: "8px 0" }}>
              No tread has been read on {r.veh} yet. The depths it shows are the ones its tires went on at.
            </div>
          ) : r.checks.map((c, i) => (
            <div key={c.date} data-check={c.date}
              style={{ ...box, padding: "10px 12px", marginTop: 8 }}>
              <div className="flex flex-wrap items-baseline" style={{ gap: "2px 14px" }}>
                <span style={{ fontFamily: FD, fontSize: 15, fontWeight: 700, color: C.green900 }}>
                  {fmtDate(c.date)}{i === 0 ? " · latest" : ""}
                </span>
                <span style={{ fontSize: 13, color: C.muted }}>{c.count} tire{c.count === 1 ? "" : "s"}</span>
                <span style={{ fontSize: 13, color: C.muted }}>
                  {c.by.length ? `by ${c.by.join(", ")}` : "reader not recorded"}
                </span>
                {c.odo != null && <span style={{ fontFamily: FM, fontSize: 12.5, color: C.muted }}>{nf(c.odo)} mi</span>}
              </div>
              <div className="flex flex-wrap" style={{ gap: 6, marginTop: 8 }}>
                {c.read.map((t) => (
                  <span key={t.pos} style={{ fontFamily: FM, fontSize: 12.5, padding: "3px 8px", borderRadius: 4,
                    background: c.low && t.pos === c.low.pos ? C.pull + "1A" : C.paper,
                    border: `1px solid ${c.low && t.pos === c.low.pos ? C.pull + "55" : C.line}`,
                    color: C.ink, whiteSpace: "nowrap" }}>
                    {t.pos} <b>{depth(t.d)}</b>
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
