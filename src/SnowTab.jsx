/* ── The Snow removal tab ─────────────────────────────────────────
   A timecard for a snow run: what time you started, and how long you
   were on each plow truck. The job — 100810, Madison Co. — the cost
   code and where the work happened are all known already, so they are
   said on the page rather than asked for.

   src/snowLine.js holds the rules. */
import React, { useState, useEffect, useMemo } from "react";
import { C, FD, FM } from "./theme.js";
import { Btn, Field, SectionLabel, inp, th, td, tdNum, linkBtn, nf, todayISO } from "./ui.jsx";
import * as clock from "./nowData.js";
import { SNOW, snowCode, snowTrucks, snowOnly, snowHours, totalOf, finishOf, sayTime,
  whyNotReady, planOf } from "./snowLine.js";

const blank = { start: "", hours: {}, note: "" };

export default function SnowTab({ date, onDate, mechanicId, entries, vehicles, codes, busy,
                                  onSave, onDelete }) {
  const [s, setS] = useState(blank);
  const [punches, setPunches] = useState(null);
  const [saved, setSaved] = useState("");

  /* Whether the day already has a punch decides whether the start time
     becomes one. Read again whenever the day changes or a save lands. */
  useEffect(() => {
    let live = true;
    setPunches(null);
    clock.shiftsForDay(mechanicId, date)
      .then((p) => { if (live) setPunches(p); })
      .catch(() => { if (live) setPunches([]); });
    return () => { live = false; };
  }, [mechanicId, date, entries]);

  const trucks = useMemo(() => snowTrucks(vehicles), [vehicles]);
  const code = snowCode(codes);
  const lines = useMemo(() => snowOnly(entries), [entries]);
  const done = useMemo(() => snowHours(entries), [entries]);
  const total = totalOf(s);
  const finish = finishOf(s.start, total);
  const hasPunch = (punches || []).length > 0;
  const why = whyNotReady(s, { codes, date });

  const setHours = (vehId, v) => setS((p) => ({ ...p, hours: { ...p.hours, [vehId]: v } }));

  const save = async () => {
    const plan = planOf(s, { date, codes, hasPunch });
    const ok = await onSave(plan);
    if (ok === false) return;
    setSaved(`${nf(plan.total, 2)} hours on job ${SNOW.job} are on your card`
      + (plan.punch ? `, clocked ${sayTime(plan.punch.start)} to ${sayTime(plan.punch.stop)}.` : "."));
    setS(blank);
  };

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3"
        style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 8,
          padding: "12px 16px" }}>
        <div>
          <div style={{ fontFamily: FD, fontSize: 22, fontWeight: 700, color: C.green900,
            lineHeight: 1.1 }}>
            Snow removal · Job {SNOW.job}, {SNOW.place}
          </div>
          <div style={{ fontSize: 12.5, color: C.muted, marginTop: 2 }}>
            {lines.length
              ? `${nf(done, 2)} hour${done === 1 ? "" : "s"} of snow removal on this day's card`
              : "Your start time and your hours on each plow truck and in the shop. The job and the code are filled in."}
          </div>
        </div>
        <Field label="Day">
          <input type="date" value={date} max={todayISO()}
            onChange={(e) => e.target.value && onDate(e.target.value)}
            style={{ ...inp, width: 170 }} />
        </Field>
      </div>

      <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 8,
        padding: "16px 18px" }}>
        <div className="grid gap-4" style={{ gridTemplateColumns: "minmax(0,220px) minmax(0,1fr)" }}>
          <Field label="Start time for the day">
            <input type="time" value={s.start}
              onChange={(e) => setS((p) => ({ ...p, start: e.target.value }))}
              style={{ ...inp, fontFamily: FM, fontSize: 18 }} />
          </Field>
          <div style={{ fontSize: 12.5, color: C.muted, lineHeight: 1.5, alignSelf: "end",
            paddingBottom: 8 }}>
            {punches == null ? "" : hasPunch
              ? "You already have a punch for this day, so this goes on the card beside it."
              : "No punch for this day yet — your start time and finish become it."}
          </div>
        </div>

        <div style={{ marginTop: 16 }}>
          <SectionLabel>Equipment and shop</SectionLabel>
          {trucks.length < SNOW.units.length && (
            <div style={{ fontSize: 13, color: C.pull, fontWeight: 600, marginBottom: 8 }}>
              {SNOW.units.filter((n) => !trucks.some((v) => v.num === n)).join(" and ")}{" "}
              {SNOW.units.length - trucks.length === 1 ? "is" : "are"} not on the roster as an active unit.
            </div>
          )}
          {(
            <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
              {[...trucks, { id: SNOW.shop.key, num: SNOW.shop.name, shop: true }].map((v) => (
                <div key={v.id} style={{ border: `1px solid ${Number(s.hours[v.id]) > 0 ? C.green700 : C.line}`,
                  borderRadius: 8, padding: "12px 14px" }}>
                  <div style={{ fontFamily: FM, fontWeight: 700, fontSize: 18, color: C.green900 }}>
                    {v.num}
                  </div>
                  <div style={{ fontSize: 12, color: C.muted, marginBottom: 8 }}>
                    {v.shop ? "Shop time on the snow job" : [v.make, v.model].filter(Boolean).join(" ")}
                  </div>
                  <Field label={v.shop ? `Hours at ${v.num}` : `Hours on ${v.num}`}>
                    <input type="number" min="0" step="0.25" inputMode="decimal"
                      value={s.hours[v.id] ?? ""} placeholder="0"
                      onChange={(e) => setHours(v.id, e.target.value)}
                      style={{ ...inp, fontFamily: FM, fontSize: 18 }} />
                  </Field>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ marginTop: 14 }}>
          <Field label="What was done">
            <input value={s.note} onChange={(e) => setS((p) => ({ ...p, note: e.target.value }))}
              placeholder="Routes plowed, salt spread — optional" style={inp} />
          </Field>
        </div>

        <div style={{ marginTop: 14, padding: "10px 12px", borderRadius: 6, background: C.paper,
          border: `1px solid ${C.line}`, fontSize: 13.5, lineHeight: 1.55, color: C.ink }}>
          {total > 0 && s.start ? (
            <>
              Started <b>{sayTime(s.start)}</b>, <b>{nf(total, 2)} hours</b> on snow removal
              {total > 0 && finish && <> — finishing <b>{sayTime(finish)}</b></>}. Charged to
              job <b>{SNOW.job}, {SNOW.place}</b>{code ? <> on code {code.code}</> : null}.
            </>
          ) : (
            <>Charged to job <b>{SNOW.job}, {SNOW.place}</b>. Put in your start time and the hours
              on each truck you ran and in the shop.</>
          )}
        </div>

        {why && (s.start || total > 0) && (
          <p style={{ fontSize: 13, color: C.watch, fontWeight: 600, marginTop: 10 }}>{why}</p>
        )}
        {/* Shown while the form is empty again after a save — the form
            being empty is exactly what "not ready" means, so that cannot
            be the test. It goes as soon as the next run is typed. */}
        {saved && !s.start && !total && (
          <p style={{ fontSize: 13, color: C.good, fontWeight: 600, marginTop: 10 }}>{saved}</p>
        )}

        <div className="flex justify-end" style={{ marginTop: 12 }}>
          <Btn disabled={busy || !!why || punches == null} onClick={save}>
            Put it on my card
          </Btn>
        </div>
      </div>

      {lines.length > 0 && (
        <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 8,
          overflow: "hidden" }}>
          <div style={{ padding: "11px 16px", borderBottom: `1px solid ${C.lineSoft}` }}>
            <SectionLabel noMargin>Snow removal on this day</SectionLabel>
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                {["Truck / shop", "Hours", "Job", "Note", ""].map((h, i) => (
                  <th key={i} style={{ ...th, textAlign: i === 1 ? "right" : "left" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lines.map((e) => (
                <tr key={e.id} style={{ borderTop: `1px solid ${C.lineSoft}` }}>
                  <td style={{ ...td, fontFamily: FM, fontWeight: 600 }}>{e.unit}</td>
                  <td style={{ ...td, ...tdNum }}>{nf(e.hours, 2)}</td>
                  <td style={{ ...td, color: C.muted }}>{e.jobLocation || SNOW.job}</td>
                  <td style={{ ...td, color: C.muted }}>{e.note || "—"}</td>
                  <td style={{ ...td, textAlign: "right" }}>
                    <button disabled={busy} onClick={() => onDelete(e.id)} className="text-link"
                      style={{ ...linkBtn, fontSize: 12.5, color: C.pull }}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
