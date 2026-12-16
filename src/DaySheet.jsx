import React, { useState, useEffect, useMemo, useRef } from "react";
import { C, FD, FM } from "./theme.js";
import { inp, nf, fmtDate } from "./ui.jsx";
import UnitPicker from "./UnitPicker.jsx";
import * as time from "./timeData.js";
import * as clock from "./nowData.js";
import * as buy from "./purchasingData.js";
import * as sheetData from "./daySheetData.js";
import { reviewLines, blockers, clockCheck } from "./sheetMatch.js";
import { sayOffline } from "./dbError.js";

/* ── Read my day sheet ────────────────────────────────────────────
   Some days the timecard is a piece of paper in a shirt pocket: truck,
   hours, what was done. This takes a picture of it, reads the lines, and
   puts them in front of the mechanic to check. Nothing is booked until
   they tap Save, and Save stays off while a line has no truck, no hours
   or no cost code.

   Lines that need a look go to the top. A truck number that is not a
   truck is never swapped for one that is: the trucks it could have been
   are offered as buttons, and the mechanic taps the right one. */

const BIG = { minHeight: 46 };
const pill = (bg, fg, bd) => ({
  display: "block", padding: "8px 11px", borderRadius: 8, marginTop: 8,
  background: bg, color: fg, border: `1px solid ${bd}`, fontSize: 13.5, fontWeight: 600, lineHeight: 1.4,
});
const BAD = pill("#FBE7E5", "#8E241F", "#EFB7B1");
const WARN = pill("#FDF3DC", "#8A5C00", "#F0D58C");

export default function DaySheet({ mechanic, date, vehicles, codes, entries, onSaved, onErr }) {
  const [stage, setStage] = useState("idle");   // idle | reading | review | saving
  const [photo, setPhoto] = useState(null);
  const [read, setRead] = useState(null);
  const [lines, setLines] = useState([]);
  const [clockHours, setClockHours] = useState(0);
  const [done, setDone] = useState(0);
  const [problem, setProblem] = useState("");
  const camRef = useRef(null);
  const fileRef = useRef(null);
  const topRef = useRef(null);

  const shops = useMemo(() => time.shopsFrom(codes), [codes]);
  const truckCodes = useMemo(() => codes.filter((c) => c.group !== "Shop" && c.code !== "SNOW"), [codes]);
  const booked = useMemo(() => entries.reduce((a, e) => a + (Number(e.hours) || 0), 0), [entries]);

  useEffect(() => { setDone(0); }, [date]);

  const start = async (file) => {
    if (!file) return;
    setProblem(""); setDone(0);
    setStage("reading");
    try {
      const p = await sheetData.shrinkPhoto(file);
      setPhoto(p);
      const [sheet, orders, shifts] = await Promise.all([
        sheetData.readSheet(mechanic.id, p),
        buy.listWorkOrders().catch(() => []),
        clock.shiftsForDay(mechanic.id, date).catch(() => []),
      ]);
      setClockHours(shifts.reduce((a, s) => a + (Number(s.clockHours) || 0), 0));
      const want = time.lastShop();
      const shopCode = (shops.find((s) => s.code === want) || (shops.length === 1 ? shops[0] : null))?.code || "";
      setRead(sheet.lines);
      /* Sorted once, here: a line that needs a look goes to the top and
         stays put while it is fixed, rather than jumping down the page
         the moment its truck is picked. */
      const all = reviewLines(sheet, { vehicles, orders, codes, shopCode })
        .map((l) => ({ ...l, flagged: !!(blockers(l).length || l.hint || l.doubts.length) }));
      setLines([...all.filter((l) => l.flagged), ...all.filter((l) => !l.flagged)]);
      setStage("review");
      setTimeout(() => topRef.current?.scrollIntoView({ block: "start" }), 50);
    } catch (e) {
      setProblem(e.message || String(e));
      setStage("idle");
    }
  };

  const patch = (key, p) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const addLine = () => setLines((ls) => [...ls, {
    key: `added-${Date.now()}`, written: "", hours: "", hoursWritten: "", what: "", parts: "",
    workOrder: "", doubts: [], dropped: false, shop: false, vehId: "", picks: [], problem: "missing",
    hint: "", shopWork: "", costCode: "", workType: "Repair", flagged: false,
  }]);

  const withBlocks = lines.map((l) => ({ ...l, blocks: blockers(l) }));
  const live = withBlocks.filter((l) => !l.dropped);
  const needLook = withBlocks.filter((l) => !l.dropped && l.flagged);
  const fine = withBlocks.filter((l) => !l.dropped && !l.flagged);
  const dropped = withBlocks.filter((l) => l.dropped);
  const toFix = live.filter((l) => l.blocks.length).length;
  const check = clockCheck(lines, { clockHours, booked });

  const save = async () => {
    setStage("saving");
    try {
      await sheetData.saveSheet({ mechanicId: mechanic.id, date, who: mechanic.name,
        lines, photo, read, vehicles });
      setDone(live.length);
      setStage("idle"); setLines([]); setPhoto(null); setRead(null);
      await onSaved?.();
    } catch (e) {
      onErr?.(sayOffline(e) || e.message || String(e));
      setStage("review");
      await onSaved?.();
    }
  };

  const cancel = () => { setStage("idle"); setLines([]); setPhoto(null); setRead(null); };

  const inputs = (
    <>
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden
        data-sheet-camera onChange={(e) => { start(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={fileRef} type="file" accept="image/*" hidden
        data-sheet-file onChange={(e) => { start(e.target.files?.[0]); e.target.value = ""; }} />
    </>
  );

  if (stage === "idle" || stage === "reading") {
    return (
      <div data-day-sheet style={{ background: "#F4F9F6", border: `2px solid ${C.green700}`,
        borderRadius: 10, padding: "14px 16px", marginBottom: 16 }}>
        {inputs}
        <div style={{ fontFamily: FD, fontSize: 12, fontWeight: 700, letterSpacing: "0.1em",
          textTransform: "uppercase", color: C.green700 }}>Wrote it on paper?</div>
        <div style={{ fontFamily: FD, fontSize: 22, fontWeight: 700, color: C.green900, marginTop: 2 }}>
          Read my day sheet
        </div>
        {done > 0 && (
          <div role="status" style={{ ...pill("#E3F1E8", C.good, "#B9DCC6"), marginBottom: 4 }}>
            ✓ {done} line{done === 1 ? "" : "s"} saved from your day sheet. The photo is kept with this day.
          </div>
        )}
        <p style={{ fontSize: 13.5, color: C.muted, margin: "4px 0 12px", lineHeight: 1.45, maxWidth: 560 }}>
          Take a picture of your sheet. The app fills in your lines for {fmtDate(date)},
          and you check them before anything is saved.
        </p>
        {problem && <div role="alert" style={{ ...BAD, marginBottom: 10 }}>{problem}</div>}
        <button type="button" disabled={stage === "reading"} onClick={() => camRef.current?.click()}
          style={{ width: "100%", maxWidth: 480, minHeight: 56, borderRadius: 8, border: 0,
            background: C.green700, color: "#fff", fontFamily: FD, fontSize: 19, fontWeight: 700,
            letterSpacing: "0.05em", cursor: stage === "reading" ? "wait" : "pointer",
            opacity: stage === "reading" ? 0.7 : 1 }}>
          {stage === "reading" ? "READING YOUR SHEET…" : "📷  READ MY SHEET"}
        </button>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 18, marginTop: 12, fontSize: 14 }}>
          <button type="button" disabled={stage === "reading"} onClick={() => fileRef.current?.click()}
            className="text-link" style={{ background: "none", border: 0, padding: 0, color: C.green600,
              fontWeight: 600, textDecoration: "underline", cursor: "pointer", fontSize: 14 }}>
            Pick a photo you already took
          </button>
          <a href="/day-sheet.html" target="_blank" rel="noopener"
            style={{ color: C.green600, fontWeight: 600 }}>Print blank day sheets</a>
        </div>
      </div>
    );
  }

  /* Called, not mounted as <Line/>: a component defined in here would be
     a new type every render, and every keystroke would throw the input
     away and lose the cursor. */
  const lineCard = (l) => {
    const bad = l.blocks.length > 0;
    const edge = bad ? (l.vehId || l.shop ? C.watch : C.pull) : (l.hint || l.doubts.length ? C.watch : C.line);
    return (
      <div key={l.key} data-sheet-line={l.written || "new"} style={{ background: C.card, border: `1px solid ${C.line}`,
        borderLeft: `5px solid ${edge}`, borderRadius: 10, padding: "12px 14px", marginBottom: 10 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
          <div style={{ flex: "1 1 170px", minWidth: 150 }}>
            <div style={lab}>{l.shop ? "Shop time" : "Truck"}{l.written && !l.shop ? ` · sheet says ${l.written}` : ""}</div>
            {l.shop ? (
              <select value={l.shopWork} onChange={(e) => patch(l.key, { shopWork: e.target.value })}
                style={{ ...inp, ...BIG }}>
                {time.SHOP_WORK.map((w) => <option key={w}>{w}</option>)}
              </select>
            ) : (
              <UnitPicker value={l.vehId} vehicles={vehicles} placeholder="Type the truck number…"
                onPick={(v) => patch(l.key, { vehId: v && !String(v).startsWith("shop:") ? v : "" })} />
            )}
          </div>
          <div style={{ width: 92 }}>
            <div style={lab}>Hours</div>
            <input inputMode="decimal" value={l.hours} aria-label="Hours"
              onChange={(e) => patch(l.key, { hours: e.target.value.replace(/[^0-9.]/g, "") })}
              style={{ ...inp, ...BIG, fontFamily: FM, textAlign: "right" }} />
          </div>
        </div>

        {!l.shop && !l.vehId && l.picks.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
            {l.picks.map((v) => (
              <button key={v.id} type="button" data-pick={v.num}
                onClick={() => patch(l.key, { vehId: v.id })}
                style={{ minHeight: 44, padding: "0 14px", borderRadius: 8, border: `2px solid ${C.green700}`,
                  background: "#fff", color: C.green700, fontFamily: FM, fontWeight: 700, fontSize: 15,
                  cursor: "pointer" }}>{v.num}</button>
            ))}
          </div>
        )}

        {l.blocks.map((b) => <div key={b} style={l.vehId || l.shop ? WARN : BAD}>{b}</div>)}
        {l.hint && <div style={WARN}>{l.hint}</div>}
        {l.doubts.map((d) => <div key={d} style={WARN}>Hard to read: {d}</div>)}

        <div style={{ display: "grid", gap: 8, marginTop: 10,
          gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
          {l.shop ? (
            <label><div style={lab}>Which shop</div>
              <select value={l.costCode} onChange={(e) => {
                patch(l.key, { costCode: e.target.value }); time.rememberShop(e.target.value);
              }} style={{ ...inp, ...BIG, borderColor: l.costCode ? C.line : C.pull }}>
                <option value="">Pick the shop…</option>
                {shops.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
              </select></label>
          ) : (
            <>
              <label><div style={lab}>Type of work</div>
                <select value={l.workType} onChange={(e) => patch(l.key, { workType: e.target.value })}
                  style={{ ...inp, ...BIG }}>
                  {time.WORK_TYPES.map((w) => <option key={w}>{w}</option>)}
                </select></label>
              <label><div style={lab}>Cost code</div>
                <select value={l.costCode} onChange={(e) => patch(l.key, { costCode: e.target.value })}
                  style={{ ...inp, ...BIG, borderColor: l.costCode ? C.line : C.pull }}>
                  <option value="">Pick a cost code…</option>
                  {truckCodes.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}
                </select></label>
            </>
          )}
          <label style={{ gridColumn: "1 / -1" }}><div style={lab}>What you did</div>
            <input value={l.what} onChange={(e) => patch(l.key, { what: e.target.value })}
              style={{ ...inp, ...BIG }} /></label>
          <label><div style={lab}>Parts</div>
            <input value={l.parts} onChange={(e) => patch(l.key, { parts: e.target.value })}
              style={{ ...inp, ...BIG }} /></label>
          <label><div style={lab}>Work order</div>
            <input value={l.workOrder} onChange={(e) => patch(l.key, { workOrder: e.target.value })}
              style={{ ...inp, ...BIG, fontFamily: FM }} /></label>
        </div>
        <div style={{ textAlign: "right", marginTop: 8 }}>
          <button type="button" onClick={() => patch(l.key, { dropped: true })}
            style={{ background: "none", border: 0, color: C.pull, fontWeight: 600, fontSize: 13.5,
              cursor: "pointer", minHeight: 36 }}>Leave this line off</button>
        </div>
      </div>
    );
  };

  return (
    <div data-day-sheet-review ref={topRef} style={{ marginBottom: 16 }}>
      <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 10,
        padding: "12px 14px", marginBottom: 12 }}>
        <div style={{ ...lab, color: C.green700 }}>Read from your sheet · {fmtDate(date)}</div>
        <div style={{ fontFamily: FD, fontSize: 22, fontWeight: 700, color: C.green900 }}>
          Check these {live.length} line{live.length === 1 ? "" : "s"}
        </div>
        <div style={{ fontSize: 13.5, color: C.muted }}>Nothing is saved yet. Tap anything to fix it.</div>
        {check.note && (
          <div data-clock-check style={WARN}>
            {nf(check.sheet, 2)} h on the sheet{booked ? ` + ${nf(booked, 2)} already on the day` : ""}
            {" · "}{nf(check.clock, 2)} h on the clock<br />
            <span style={{ fontWeight: 500 }}>{check.note}</span>
          </div>
        )}
        {photo?.url && (
          <details style={{ marginTop: 10 }}>
            <summary style={{ cursor: "pointer", color: C.green600, fontWeight: 600, fontSize: 14 }}>
              Look at the photo
            </summary>
            <img src={photo.url} alt="Your day sheet"
              style={{ width: "100%", maxWidth: 520, marginTop: 8, borderRadius: 6, border: `1px solid ${C.line}` }} />
          </details>
        )}
      </div>

      {needLook.length > 0 && (
        <div style={{ ...lab, color: C.pull, margin: "4px 0 8px" }}>
          Check these first
        </div>
      )}
      {needLook.map(lineCard)}
      {fine.length > 0 && (
        <div style={{ ...lab, margin: "4px 0 8px" }}>
          {needLook.length ? "The rest" : `${fine.length === 1 ? "It looks" : "They look"} right`}
        </div>
      )}
      {fine.map(lineCard)}

      {dropped.length > 0 && (
        <div style={{ fontSize: 13.5, color: C.muted, margin: "4px 0 10px" }}>
          Left off: {dropped.map((l) => (
            <button key={l.key} type="button" onClick={() => patch(l.key, { dropped: false })}
              style={{ background: "none", border: 0, color: C.green600, textDecoration: "underline",
                cursor: "pointer", fontSize: 13.5, marginRight: 8 }}>
              {l.written || "a line"} (put back)
            </button>
          ))}
        </div>
      )}

      <button type="button" onClick={addLine}
        style={{ background: "none", border: `1px dashed ${C.green700}`, color: C.green700, borderRadius: 8,
          width: "100%", minHeight: 46, fontFamily: FD, fontWeight: 700, fontSize: 15, letterSpacing: "0.05em",
          cursor: "pointer", marginBottom: 12 }}>+ ADD A LINE THE SHEET MISSED</button>

      <div style={{ display: "flex", gap: 10 }}>
        <button type="button" onClick={cancel} disabled={stage === "saving"}
          style={{ flex: 1, minHeight: 52, borderRadius: 8, border: `2px solid ${C.green700}`, background: "#fff",
            color: C.green700, fontFamily: FD, fontWeight: 700, fontSize: 16, letterSpacing: "0.05em",
            cursor: "pointer" }}>CANCEL</button>
        <button type="button" data-sheet-save onClick={save}
          disabled={stage === "saving" || toFix > 0 || live.length === 0}
          style={{ flex: 2, minHeight: 52, borderRadius: 8, border: 0,
            background: toFix > 0 || live.length === 0 ? "#9AA9A0" : C.green700, color: "#fff",
            fontFamily: FD, fontWeight: 700, fontSize: 16, letterSpacing: "0.05em",
            cursor: toFix > 0 ? "not-allowed" : "pointer" }}>
          {stage === "saving" ? "SAVING…"
            : toFix > 0 ? `FIX ${toFix} LINE${toFix === 1 ? "" : "S"} TO SAVE`
            : `SAVE ${live.length} LINE${live.length === 1 ? "" : "S"}`}
        </button>
      </div>
    </div>
  );
}

const lab = {
  fontFamily: FD, fontSize: 11.5, fontWeight: 700, letterSpacing: "0.09em",
  textTransform: "uppercase", color: C.muted, marginBottom: 4,
};

/* The photos of the sheets behind one person's day — on their own
   timecard and on the supervisor's copy of it. Nothing shows when there
   are none, which is most days. */
export function DaySheetPhotos({ mechanicId, date, nonce = 0 }) {
  const [list, setList] = useState([]);
  useEffect(() => {
    let live = true;
    sheetData.sheetsForDay(mechanicId, date).then((l) => { if (live) setList(l); }).catch(() => {});
    return () => { live = false; };
  }, [mechanicId, date, nonce]);
  if (!list.length) return null;
  return (
    <div data-day-sheet-photos style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 8,
      padding: "10px 14px", marginBottom: 14, display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center" }}>
      {list.map((s) => (
        <a key={s.id} href={s.url || undefined} target="_blank" rel="noopener"
          style={{ display: "flex", gap: 10, alignItems: "center", color: C.ink, textDecoration: "none" }}>
          {s.url
            ? <img src={s.url} alt="Day sheet" style={{ width: 56, height: 70, objectFit: "cover", borderRadius: 4,
                border: `1px solid ${C.line}` }} />
            : <span style={{ width: 56, height: 70, background: C.paper, borderRadius: 4 }} />}
          <span>
            <b style={{ display: "block", fontSize: 14 }}>Day sheet photo</b>
            <span style={{ fontSize: 12.5, color: C.muted }}>
              {s.lines} line{s.lines === 1 ? "" : "s"} entered from it
              {s.at ? ` · ${new Date(s.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}
              {" · tap to open"}
            </span>
          </span>
        </a>
      ))}
    </div>
  );
}
