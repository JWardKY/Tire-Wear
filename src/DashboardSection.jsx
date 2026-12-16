import React, { useState, useEffect, useCallback } from "react";
import { C, FD, FM } from "./theme.js";
import { th, td } from "./ui.jsx";
import Icon from "./NavIcons.jsx";
import { loadShop, recentActivity } from "./dashboardData.js";
import { sayOffline } from "./dbError.js";
import { usePhone } from "./usePhone.js";
import { displayName } from "./names.js";

/* ── Shop dashboard ───────────────────────────────────────────────
   The Shop tab's home: one card per queue, each one a door into the
   page that holds the list, then what has been done on the trucks
   lately. The numbers are counted by the same rules as the pages they
   open (dashboardData.js), so a card never promises a list it does not
   lead to. Nothing here writes.

   On a phone it is the home screen: whether you are on the clock, two
   big shortcuts, then the same cards two across with just the number. */

const WIDTH = 1400;

const when = (v) => {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", { month: "2-digit", day: "2-digit", year: "2-digit",
    hour: "numeric", minute: "2-digit" }).replace(",", "");
};

const TAG = {
  Defect: { bg: "#FFF7E0", fg: "#8A6100" },
  "Work order": { bg: "#EEF3F0", fg: C.green700 },
  Tires: { bg: "#EAF1FB", fg: "#1F4E8C" },
  PM: { bg: "#F1ECFA", fg: "#5B3B9A" },
  Parts: { bg: "#EEF1F4", fg: "#3A4A58" },
};

const clockTime = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
};

export default function DashboardSection({ go, who }) {
  const phone = usePhone();
  const [n, setN] = useState(null);
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const [counts, recent] = await Promise.all([loadShop(who), recentActivity(12)]);
      setN(counts); setRows(recent); setErr("");
    } catch (e) { setErr(sayOffline(e, "load") || e.message || String(e)); }
  }, [who]);

  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);

  const cards = n ? [
    { label: "Open defects", icon: "defects", value: n.openDefects, alert: n.openDefects > 0,
      sub: `${n.majorDefects} major · from Motive DVIRs`, to: () => go?.("defects", "open") },
    { label: "Work orders open", icon: "work", value: n.woOpen,
      sub: `${n.woHold} on hold · ${n.woDoneWeek} done last 7 days`, to: () => go?.("work", "orders") },
    { label: "PM overdue", icon: "pm", value: n.pmOver, alert: n.pmOver > 0,
      sub: `${n.pmName || "PM"} · ${n.pmSoon} more due soon`, to: () => go?.("pm", "due") },
    ...(n.greaseName ? [{ label: "Grease overdue", icon: "pm", value: n.greaseOver,
      alert: n.greaseOver > 0, sub: `${n.greaseName} · ${n.greaseSoon} more due soon`,
      to: () => go?.("pm", "due") }] : []),
    { label: "Waiting on Motive", icon: "check", value: n.waitingMotive,
      sub: "Repaired here, not yet closed in Motive", to: () => go?.("defects", "repaired") },
    { label: "Tires at pull depth", icon: "tire", value: n.tiresAtPull, alert: n.tiresAtPull > 0,
      sub: `${n.tiresPulledMonth} pulled in the last 30 days`, to: () => go?.("tires", "fleet") },
    { label: "Parts to reorder", icon: "cart", value: n.partsReorder, warn: n.partsReorder > 0,
      sub: "At or below the reorder point", to: () => go?.("inventory", "reorder") },
    { label: "On the clock", icon: "now", value: n.onClock,
      sub: "Mechanics punched in now", to: () => go?.("now") },
  ] : [];

  if (phone) return <PhoneHome {...{ n, rows, err, cards, go, who }} />;

  return (
    <div className="mx-auto w-full" style={{ maxWidth: WIDTH, padding: "16px 16px 60px" }}>
      {err && (
        <div style={{ background: "#FDECEA", border: "1px solid #F5C2BD", color: C.pull,
          borderRadius: 6, padding: "10px 14px", marginBottom: 12, fontSize: 14 }}>{err}</div>
      )}

      <div className="dash-cards" style={{ display: "grid", gap: 14,
        gridTemplateColumns: "repeat(auto-fill,minmax(min(100%,230px),1fr))" }}>
        {!n && !err && <div style={{ color: C.muted, fontSize: 14 }}>Counting…</div>}
        {cards.map((c) => (
          <button key={c.label} type="button" onClick={c.to} title={`Open ${c.label.toLowerCase()}`}
            className="dash-card"
            style={{ textAlign: "left", background: C.card, border: `1px solid ${C.line}`,
              borderRadius: 4, padding: "16px 18px", cursor: "pointer", font: "inherit",
              color: "inherit", minHeight: 128, display: "flex", flexDirection: "column",
              justifyContent: "flex-start", alignItems: "stretch" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, color: C.green700,
              fontWeight: 700, fontSize: 16 }}>
              <Icon name={c.icon} size={18} />{c.label}
            </div>
            <div style={{ fontSize: 40, fontWeight: 500, lineHeight: 1.1, margin: "8px 0 2px",
              color: c.alert ? C.pull : c.warn ? C.watch : C.ink }}>{c.value}</div>
            <div style={{ color: C.muted, fontSize: 14.5 }}>{c.sub}</div>
          </button>
        ))}
      </div>

      <section style={{ marginTop: 16, background: C.card, border: `1px solid ${C.line}`, borderRadius: 4 }}>
        <h2 style={{ margin: 0, fontSize: 19, fontWeight: 700, padding: "14px 16px",
          borderBottom: `1px solid ${C.line}` }}>Recent activity</h2>
        <div style={{ overflowX: "auto", padding: "14px 16px 16px" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760,
            border: `1px solid ${C.line}` }}>
            <thead><tr>
              {["Date", "Type", "Description", "Truck", "By"].map((h) => (
                <th key={h} style={{ ...th, background: "#E9EEF5", textAlign: "left" }}>{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {rows && !rows.length && (
                <tr><td colSpan={5} style={{ ...td, color: C.muted }}>Nothing done on the trucks yet.</td></tr>
              )}
              {(rows || []).map((r) => {
                const tone = TAG[r.kind] || TAG.Parts;
                return (
                  <tr key={r.id} style={{ borderTop: `1px solid ${C.lineSoft}` }}>
                    <td style={{ ...td, whiteSpace: "nowrap", color: C.muted }}>{when(r.at)}</td>
                    <td style={{ ...td, whiteSpace: "nowrap" }}>
                      <span title={r.label} style={{ fontFamily: FD, fontSize: 12, fontWeight: 700,
                        letterSpacing: "0.05em", textTransform: "uppercase", padding: "2px 8px",
                        borderRadius: 3, background: tone.bg, color: tone.fg }}>{r.kind}</span>
                    </td>
                    <td style={td}>{r.summary}</td>
                    <td style={{ ...td, fontFamily: FM, fontWeight: 600, fontSize: 13 }}>
                      {r.unit ? (
                        <button type="button" onClick={() => go?.("truck", null, { unit: r.unit })}
                          title={`Open ${r.unit}'s truck file`}
                          style={{ background: "none", border: "none", padding: 0, cursor: "pointer",
                            font: "inherit", color: C.green700, textDecoration: "underline" }}>
                          {r.unit}
                        </button>
                      ) : "—"}
                    </td>
                    <td style={{ ...td, color: C.muted }}>{r.by}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

/* ── The phone's home screen ──────────────────────────────────────
   Big and few. The clock first, because it is the first thing a
   mechanic does with the phone; then the two jobs that take a truck
   number (look a truck up, record a PM or a grease); then the same
   counts as the desk, two across, number only. */
function PhoneHome({ n, rows, err, cards, go, who }) {
  const first = displayName(who).split(" ")[0];
  const big = {
    display: "flex", alignItems: "center", gap: 12, width: "100%", minHeight: 64,
    padding: "0 18px", borderRadius: 14, cursor: "pointer", font: "inherit",
    fontSize: 18, fontWeight: 700, textAlign: "left",
  };
  return (
    <div style={{ padding: "14px 14px 24px" }}>
      {err && (
        <div style={{ background: "#FDECEA", border: "1px solid #F5C2BD", color: C.pull,
          borderRadius: 10, padding: "12px 14px", marginBottom: 12, fontSize: 15 }}>{err}</div>
      )}

      {first && (
        <div style={{ fontSize: 15, color: C.muted, margin: "0 2px 10px" }}>Hi {first}</div>
      )}

      {n && (n.meSince ? (
        <button type="button" onClick={() => go?.("timecard", "today")}
          style={{ ...big, minHeight: 76, background: "#E6F2EA", border: `2px solid ${C.good}`, color: C.green900 }}>
          <Icon name="clock" size={30} style={{ color: C.good }} />
          <span style={{ flex: 1 }}>
            On the clock
            <span style={{ display: "block", fontSize: 14.5, fontWeight: 500, color: C.muted }}>
              since {clockTime(n.meSince)} · tap for your timecard
            </span>
          </span>
          <Icon name="chevron" size={22} />
        </button>
      ) : (
        <button type="button" onClick={() => go?.("timecard", "today")}
          style={{ ...big, minHeight: 76, background: C.green700, border: "none", color: "#fff",
            fontSize: 22, justifyContent: "center", letterSpacing: "0.02em" }}>
          <Icon name="clock" size={30} />
          Clock in
        </button>
      ))}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10 }}>
        <button type="button" onClick={() => go?.("truck")}
          style={{ ...big, fontSize: 16, background: "#fff", border: `1px solid ${C.line}`, color: C.ink }}>
          <Icon name="truck" size={24} style={{ color: C.green700 }} />Find a truck
        </button>
        <button type="button" onClick={() => go?.("pm", "due")}
          style={{ ...big, fontSize: 16, background: "#fff", border: `1px solid ${C.line}`, color: C.ink }}>
          <Icon name="pm" size={24} style={{ color: C.green700 }} />PM &amp; grease
        </button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 18 }}>
        {!n && !err && <div style={{ color: C.muted, fontSize: 15 }}>Counting…</div>}
        {cards.map((c) => (
          <button key={c.label} type="button" onClick={c.to} className="dash-card"
            style={{ textAlign: "left", background: C.card, border: `1px solid ${C.line}`,
              borderRadius: 14, padding: "12px 14px", cursor: "pointer", font: "inherit",
              color: "inherit", minHeight: 100, display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 36, fontWeight: 600, lineHeight: 1.05,
              color: c.alert ? C.pull : c.warn ? C.watch : C.ink }}>{c.value}</div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: "auto",
              paddingTop: 6, color: C.green700, fontWeight: 700, fontSize: 14.5, lineHeight: 1.25 }}>
              <Icon name={c.icon} size={16} />{c.label}
            </div>
          </button>
        ))}
      </div>

      {rows && rows.length > 0 && (
        <section style={{ marginTop: 22 }}>
          <h2 style={{ margin: "0 2px 8px", fontSize: 17, fontWeight: 700 }}>Lately</h2>
          <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 14 }}>
            {rows.slice(0, 6).map((r, i) => (
              <div key={r.id} style={{ padding: "12px 14px",
                borderTop: i ? `1px solid ${C.lineSoft}` : "none" }}>
                <div style={{ fontSize: 15, lineHeight: 1.35 }}>{r.summary}</div>
                <div style={{ fontSize: 13, color: C.muted, marginTop: 3 }}>
                  {r.unit && <b style={{ fontFamily: FM, color: C.ink }}>{r.unit}</b>}
                  {r.unit ? " · " : ""}{when(r.at)}{r.by ? ` · ${r.by}` : ""}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
