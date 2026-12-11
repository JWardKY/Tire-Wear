import React, { useState, useEffect, useCallback } from "react";
import { C, FD, FM } from "./theme.js";
import { th, td } from "./ui.jsx";
import Icon from "./NavIcons.jsx";
import { loadShop, recentActivity } from "./dashboardData.js";
import { sayOffline } from "./dbError.js";

/* ── Shop dashboard ───────────────────────────────────────────────
   The Shop tab's home: one card per queue, each one a door into the
   page that holds the list, then what has been done on the trucks
   lately. The numbers are counted by the same rules as the pages they
   open (dashboardData.js), so a card never promises a list it does not
   lead to. Nothing here writes. */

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

export default function DashboardSection({ go }) {
  const [n, setN] = useState(null);
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const [counts, recent] = await Promise.all([loadShop(), recentActivity(12)]);
      setN(counts); setRows(recent); setErr("");
    } catch (e) { setErr(sayOffline(e, "load") || e.message || String(e)); }
  }, []);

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
