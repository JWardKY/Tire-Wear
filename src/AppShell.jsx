import React, { useState, useCallback, useEffect, useRef } from "react";
import AllenLogo from "./AllenLogo.jsx";
import { C, FB, FD, FM } from "./theme.js";
import { SECTIONS, GROUPS, ICONS, findSection, groupOf } from "./sections.jsx";
import SupervisorGate, { readSupervisor, forgetSupervisor } from "./SupervisorGate.jsx";
import Icon from "./NavIcons.jsx";
import { loadShop } from "./dashboardData.js";
import { usePhone, useTouch } from "./usePhone.js";
import { displayName, initials } from "./names.js";

/* The frame every section hangs in.

   A white bar across the top: the mark, five tabs (Shop, Timecard, Parts,
   Tires, Supervisor — GROUPS in sections.jsx), then help and who you
   are. Down the left, the pages inside the tab that is open, each with
   its count where it has one; the open page's own sub-pages sit under
   it. Then a breadcrumb, the page's title, and the page.

   Below 900px — an iPad standing up, a phone — there is no room for a
   menu down the side, so the same items run across the top of the page
   as a scrolling strip instead.

   On a phone (under 640px, usePhone.js) the frame is simpler still: the
   page's name across the top, its sub-pages as big pills under it, and a
   bar of five big buttons along the bottom where a thumb reaches —
   Home, Timecard, Jobs, Defects, and More for everything else. No
   breadcrumb and no description: on a phone that is a third of the
   screen gone before the page starts.

   Where you were is remembered on the device, so the iPad that lives on
   the Now board reopens on the Now board. */

const NAV_KEY = "tirewear:nav";

/* The phone's bottom bar: what a mechanic opens ten times a day. The
   rest is one tap further, under More. `badge` is a key of badgesFrom. */
const PHONE_BAR = [
  { key: "dashboard", label: "Home", icon: "dashboard" },
  { key: "timecard", label: "Timecard", icon: "clock" },
  { key: "work", label: "Jobs", icon: "work", badge: "work" },
  { key: "defects", label: "Defects", icon: "defects", badge: "defects" },
];
const SIDE = 248;

export { displayName, initials };

/* A menu that closes when you tap anywhere else or press Escape. */
function useDismiss(open, setOpen) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("touchstart", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open, setOpen]);
  return ref;
}

function readNav() {
  try {
    const v = JSON.parse(localStorage.getItem(NAV_KEY) || "null");
    if (v && SECTIONS.some((s) => s.key === v.section)) return v;
  } catch { /* private window, blocked storage: start fresh */ }
  return null;
}

const menuBox = {
  position: "absolute", top: "calc(100% + 6px)", zIndex: 50, minWidth: 220,
  background: C.card, border: `1px solid ${C.line}`, borderRadius: 6,
  boxShadow: "0 8px 24px rgba(12,42,27,0.18)", padding: 6,
  display: "flex", flexDirection: "column",
};

const menuItem = {
  textAlign: "left", background: "transparent", border: "none", borderRadius: 4,
  padding: "12px 14px", minHeight: 48, cursor: "pointer", fontFamily: FB,
  fontSize: 15, fontWeight: 600, color: C.ink,
};

/* The count beside a page in the left menu. Red where the number is a
   problem, plain where it is a size. */
function badgesFrom(n) {
  if (!n) return {};
  const b = (v, red) => (v ? { v, red: !!red } : null);
  return {
    now: n.onClock ? { v: `${n.onClock} on` } : null,
    defects: b(n.openDefects, true),
    "defects:open": b(n.openDefects, true),
    "defects:repaired": b(n.waitingMotive),
    work: b(n.woOpen),
    "work:orders": b(n.woOpen),
    pm: b(n.pmOver + (n.greaseOver || 0), true),
    "pm:due": b(n.pmOver + (n.greaseOver || 0), true),
    "tires:fleet": b(n.tiresAtPull, true),
    "inventory:reorder": b(n.partsReorder),
  };
}

export default function AppShell({ who, onSwitchUser }) {
  const saved = useRef(readNav()).current;
  const [sectionKey, setSectionKey] = useState(saved?.section || "dashboard");
  const [subTabs, setSubTabs] = useState(saved?.subs || {});
  /* The tab Help was opened from, so the menu down the side stays put. */
  const [lastGroup, setLastGroup] = useState(groupOf(saved?.section || "dashboard"));
  const [busy, setBusy] = useState(false);
  const [counts, setCounts] = useState(null);
  /* Supervisor is the only section the shop floor does not open. */
  const [supervisor, setSupervisor] = useState(() => readSupervisor());

  /* A number on one screen is a question another screen answers. `go`
     hands over the section, the sub-tab, and optionally a focus the
     target understands. The focus is cleared the moment somebody
     navigates by hand, so a filter arrived at by a tap never quietly
     outlives the tap. */
  const [focus, setFocus] = useState(null);      // { section, what }
  const [meOpen, setMeOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const phone = usePhone();
  const touch = useTouch();
  /* On a phone or an iPad the Dashboard is a plain home screen, and
     goes by Home. */
  const labelOf = (s) => ((phone || touch) && s.key === "dashboard" ? "Home" : s.label);
  const meRef = useDismiss(meOpen, setMeOpen);

  const section = findSection(sectionKey);
  const Body = section.Component;
  const tab = subTabs[section.key] || section.subTabs?.[0]?.[0] || null;
  const groupKey = groupOf(section.key, lastGroup);
  const group = GROUPS.find((g) => g.key === groupKey) || GROUPS[0];

  useEffect(() => {
    if (section.key !== "help") setLastGroup(groupOf(section.key));
    try { localStorage.setItem(NAV_KEY, JSON.stringify({ section: section.key, subs: subTabs })); }
    catch { /* storage refused: the app still works, it just will not remember */ }
  }, [section.key, subTabs]);

  /* The menu's counts: on arrival, on every page change, and each
     minute. Allowed to fail — a menu without numbers is still a menu. */
  const refresh = useCallback(() => { loadShop().then(setCounts).catch(() => {}); }, []);
  useEffect(() => { refresh(); }, [refresh, sectionKey]);
  useEffect(() => {
    const t = setInterval(refresh, 60000);
    return () => clearInterval(t);
  }, [refresh]);

  const open = (key, sub) => {
    setFocus(null); setMeOpen(false); setMoreOpen(false); setSectionKey(key);
    if (sub) setSubTabs((p) => ({ ...p, [key]: sub }));
    window.scrollTo({ top: 0 });
  };
  const openGroup = (g) => {
    const first = g.sections[0];
    open(first);
  };

  const go = useCallback((key, t, what) => {
    setMoreOpen(false);
    setSectionKey(key);
    if (t) setSubTabs((p) => ({ ...p, [key]: t }));
    setFocus(what ? { section: key, what } : null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);
  const clearFocus = useCallback(() => setFocus(null), []);

  const name = displayName(who);
  const locked = section.supervisor && !supervisor;
  const badges = badgesFrom(counts);

  const subLabel = section.subTabs?.find(([k]) => k === tab)?.[1];
  const title = !locked && subLabel ? subLabel : labelOf(section);
  const blurb = (phone || touch) && section.key === "dashboard"
    ? "Clock in, and the places you go most"
    : typeof section.blurb === "function" ? section.blurb(tab) : section.blurb;

  /* The breadcrumb: tab, page, sub-page, without saying a name twice
     ("Tires / Tires / Fleet" or "Work orders / Work orders"). */
  const crumbs = [];
  const push = (c) => { if (c && crumbs[crumbs.length - 1] !== c) crumbs.push(c); };
  push(section.key === "help" ? "Help" : group.label);
  push(labelOf(section));
  if (!locked) push(subLabel);

  /* The left menu's items for the open tab. A tab of one section lists
     that section's pages; Shop lists its sections, with the open one's
     pages under it. */
  const items = [];
  const single = group.sections.length === 1 ? findSection(group.sections[0]) : null;
  if (single && single.subTabs && !(single.supervisor && !supervisor)) {
    single.subTabs.forEach(([k, label]) => items.push({
      id: `${single.key}:${k}`, label, depth: 0,
      active: section.key === single.key && tab === k,
      onClick: () => open(single.key, k),
    }));
  } else {
    group.sections.map(findSection).forEach((s) => {
      const here = section.key === s.key;
      items.push({
        id: s.key, label: labelOf(s), depth: 0,
        active: here && (!s.subTabs || locked), parent: here && s.subTabs && !locked,
        locked: s.supervisor && !supervisor,
        onClick: () => open(s.key),
      });
      if (here && s.subTabs && !(s.supervisor && !supervisor)) {
        s.subTabs.forEach(([k, label]) => items.push({
          id: `${s.key}:${k}`, label, depth: 1, active: tab === k,
          onClick: () => open(s.key, k),
        }));
      }
    });
  }

  /* On a phone the bottom bar and More do the pages; the pills under the
     title are just the open page's own sub-pages. */
  const phoneItems = section.subTabs && !locked
    ? section.subTabs.map(([k, label]) => ({
      id: `${section.key}:${k}`, label, depth: 1, active: tab === k,
      onClick: () => open(section.key, k),
    }))
    : [];
  const phoneTitle = labelOf(section);
  const inBar = PHONE_BAR.some((b) => b.key === section.key);

  /* Everything not on the bottom bar, for More: one big row a page. A tab
     of one page goes by the tab's name (Parts, not Inventory). */
  const moreRows = [];
  GROUPS.forEach((g) => g.sections.forEach((k) => {
    if (PHONE_BAR.some((b) => b.key === k)) return;
    const s = findSection(k);
    moreRows.push({ key: k, label: g.sections.length === 1 ? g.label : s.label,
      icon: ICONS[k] || (g.key === "tires" ? "tire" : g.key === "parts" ? "box" : g.key === "supervisor" ? "people" : "list"),
      locked: s.supervisor && !supervisor, badge: badges[k] });
  }));
  moreRows.push({ key: "help", label: "Help", icon: "help" });

  const sideItem = (it) => {
    const badge = badges[it.id];
    return (
      <button key={it.id} type="button" onClick={it.onClick}
        aria-current={it.active ? "page" : undefined}
        title={badge ? `${it.label} — ${badge.v}` : undefined}
        className={`side-item${it.active ? " on" : ""}`}
        style={{
          display: "flex", alignItems: "center", gap: 12, width: "100%", textAlign: "left",
          minHeight: it.depth ? 44 : 48, padding: it.depth ? "8px 14px 8px 44px" : "10px 14px 10px 18px",
          background: it.active ? "#E6EEE9" : "transparent", border: "none", cursor: "pointer",
          fontFamily: FB, fontSize: it.depth ? 15 : 16, position: "relative",
          fontWeight: it.active || it.parent ? 700 : 500,
          color: it.active || it.parent ? C.green700 : "#2B3A48",
        }}>
        <Icon name={ICONS[it.id] || "list"} size={it.depth ? 17 : 20} />
        <span style={{ flex: 1 }}>{it.label}</span>
        {it.locked && <Icon name="lock" size={15} style={{ color: C.muted }} />}
        {/* Hidden from the button's name, so it is "Defects", not
            "Defects 2"; the count is in the title instead. */}
        {badge && (
          <span aria-hidden="true" style={{ fontFamily: FB, fontSize: 12.5, fontWeight: 600, borderRadius: 10,
            padding: "1px 8px", background: badge.red ? "#FDECEA" : "#fff",
            border: `1px solid ${badge.red ? "#F5C2BD" : C.line}`,
            color: badge.red ? C.pull : C.muted }}>{badge.v}</span>
        )}
        {it.active && <span aria-hidden="true" style={{ position: "absolute", right: 0, top: "50%",
          transform: "translateY(-50%)", borderTop: "7px solid transparent",
          borderBottom: "7px solid transparent", borderRight: `7px solid ${C.yellow}` }} />}
      </button>
    );
  };

  const stripItem = (it) => {
    const badge = badges[it.id];
    return (
      <button key={it.id} type="button" onClick={it.onClick}
        aria-current={it.active ? "page" : undefined}
        title={badge ? `${it.label} — ${badge.v}` : undefined}
        style={{
          display: "flex", alignItems: "center", gap: 7, whiteSpace: "nowrap",
          minHeight: 44, padding: "0 13px", borderRadius: 22, cursor: "pointer",
          fontFamily: FB, fontSize: 15, fontWeight: it.active || it.parent ? 700 : 500,
          border: `1px solid ${it.active ? C.green700 : C.line}`,
          background: it.active ? C.green700 : it.parent ? "#E6EEE9" : "#fff",
          color: it.active ? "#fff" : it.parent ? C.green700 : C.ink,
        }}>
        <Icon name={ICONS[it.id] || "list"} size={17} />
        {it.label}
        {badge && <span aria-hidden="true" style={{ fontSize: 12.5, fontWeight: 700,
          color: it.active ? "#fff" : badge.red ? C.pull : C.muted }}>{badge.v}</span>}
      </button>
    );
  };

  return (
    <div style={{ fontFamily: FB, background: C.paper, minHeight: "100vh", color: C.ink }}>
      {/* ── The bar across the top ─────────────────────────────── */}
      <header className="no-print shell-top" style={{ background: "#fff", borderBottom: `1px solid ${C.line}`,
        position: "sticky", top: 0, zIndex: 40 }}>
        <div style={{ display: "flex", alignItems: "stretch", minHeight: 64, padding: "0 16px", gap: 8 }}>
          <button type="button" onClick={() => openGroup(GROUPS[0])} title="Shop dashboard"
            style={{ display: "flex", alignItems: "center", gap: 12, background: "none", border: "none",
              cursor: "pointer", padding: phone ? "0 12px 0 0" : "0 18px 0 0", marginRight: 4,
              borderRight: `1px solid ${C.line}`, alignSelf: "center", height: 42 }}>
            <span style={{ color: C.green700 }}><AllenLogo variant="compact" height={phone ? 26 : 34} /></span>
            <span className="wide-only" style={{ fontFamily: FD, fontSize: 15, fontWeight: 700,
              letterSpacing: "0.12em", textTransform: "uppercase", color: C.green700 }}>
              Haul Division
            </span>
          </button>

          {phone ? (
            <h1 style={{ margin: 0, flex: "1 1 auto", minWidth: 0, alignSelf: "center",
              fontFamily: FB, fontSize: 20, fontWeight: 700, color: C.green900,
              whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {phoneTitle}
            </h1>
          ) : (
          <nav aria-label="Sections" className="top-tabs" style={{ display: "flex", alignItems: "stretch",
            overflowX: "auto", flex: "1 1 auto", minWidth: 0 }}>
            {GROUPS.map((g) => {
              const on = section.key !== "help" && g.key === groupKey;
              return (
                <button key={g.key} type="button" onClick={() => openGroup(g)}
                  aria-current={on ? "page" : undefined}
                  style={{
                    padding: "0 16px", minHeight: 64, background: "none", border: "none",
                    borderBottom: `3px solid ${on ? C.green700 : "transparent"}`,
                    borderTop: "3px solid transparent", cursor: "pointer", whiteSpace: "nowrap",
                    fontFamily: FB, fontSize: 17, fontWeight: on ? 700 : 500,
                    color: on ? C.green700 : "#334155",
                  }}>
                  {g.label}
                </button>
              );
            })}
          </nav>
          )}

          <div style={{ display: "flex", alignItems: "center", gap: 10, marginLeft: "auto" }}>
            {busy && <span style={{ fontFamily: FM, fontSize: 11, color: C.green700 }}>Saving…</span>}
            {!phone && <button type="button" onClick={() => open("help")} aria-label="Help" title="Help"
              aria-current={section.key === "help" ? "page" : undefined}
              style={{ width: 44, height: 44, borderRadius: "50%", display: "grid", placeItems: "center",
                cursor: "pointer", border: `1px solid ${section.key === "help" ? C.green700 : "transparent"}`,
                background: section.key === "help" ? "#E6EEE9" : "transparent", color: C.muted }}>
              <Icon name="help" size={22} />
            </button>}

            <div ref={meRef} style={{ position: "relative" }}>
              <button type="button" onClick={() => setMeOpen((v) => !v)}
                aria-haspopup="menu" aria-expanded={meOpen}
                aria-label={name ? `Signed in as ${name}` : "Who is using this"}
                title={name || "Who is using this"}
                style={{ width: 44, height: 44, borderRadius: "50%", border: "none", cursor: "pointer",
                  background: C.green700, color: "#fff", fontFamily: FB, fontWeight: 700, fontSize: 15 }}>
                {initials(name)}
              </button>
              {meOpen && (
                <div role="menu" style={{ ...menuBox, right: 0 }}>
                  {who && (
                    <div style={{ padding: "8px 12px 10px", borderBottom: `1px solid ${C.lineSoft}`, marginBottom: 4 }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{name}</div>
                      <div style={{ fontFamily: FM, fontSize: 11.5, color: C.muted }}>{who}</div>
                    </div>
                  )}
                  {supervisor && (
                    <button role="menuitem" type="button"
                      onClick={() => { forgetSupervisor(); setSupervisor(null); setMeOpen(false); }}
                      title={`Signed in as ${supervisor.name} for the supervisor tab`}
                      style={menuItem}>
                      Lock {supervisor.name.split(" ")[0]}
                    </button>
                  )}
                  <button role="menuitem" type="button" onClick={() => { setMeOpen(false); onSwitchUser(); }}
                    style={menuItem}>
                    Switch user
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <div style={{ display: "flex", alignItems: "stretch" }}>
        {/* ── The menu down the left ─────────────────────────────── */}
        <aside className="no-print side-rail" aria-label={`${group.label} pages`}
          style={{ width: SIDE, flex: "none", background: "#F6F8FA", borderRight: `1px solid ${C.line}`,
            padding: "8px 0", position: "sticky", top: 65, alignSelf: "flex-start",
            height: "calc(100vh - 65px)", overflowY: "auto" }}>
          {items.map(sideItem)}
        </aside>

        <main style={{ flex: 1, minWidth: 0,
          paddingBottom: phone ? "calc(84px + env(safe-area-inset-bottom))" : 0 }}>
          {/* The same centred column every page's body sits in, so the
              title lines up over the page on a wide screen. */}
          <div className="no-print page-head mx-auto w-full" style={{ maxWidth: 1400, padding: "0 16px" }}>
            {/* The same items across the top, where there is no room down the side. */}
            {phone ? (phoneItems.length > 0 && (
              <nav aria-label={`${section.label} pages`}
                style={{ display: "flex", gap: 8, overflowX: "auto", padding: "12px 0 4px" }}>
                {phoneItems.map(stripItem)}
              </nav>
            )) : (
            <nav aria-label={`${group.label} pages`} className="side-strip"
              style={{ display: "flex", gap: 6, overflowX: "auto", padding: "10px 0 2px" }}>
              {items.map(stripItem)}
            </nav>
            )}

            {!phone && (<>
            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "14px 0 12px",
              borderBottom: "1px dashed #C6CFD9", fontSize: 16, fontWeight: 700, flexWrap: "wrap" }}
              aria-label="You are here">
              <Icon name={ICONS[section.key] || "list"} size={18} style={{ color: C.green700 }} />
              {crumbs.map((c, i) => (
                <React.Fragment key={c}>
                  {i > 0 && <span style={{ color: C.muted, fontWeight: 400 }}>/</span>}
                  <span>{c}</span>
                </React.Fragment>
              ))}
            </div>

            <h1 style={{ margin: "16px 0 0", fontFamily: FB, fontSize: 30, fontWeight: 500,
              color: "#3A4A58", lineHeight: 1.15 }}>
              {title}
            </h1>
            {blurb && <p style={{ margin: "4px 0 0", fontSize: 14, color: C.muted }}>{blurb}</p>}
            <div style={{ borderBottom: `1px solid ${C.line}`, marginTop: 12 }} />
            </>)}
          </div>

          {locked ? (
            <div className="mx-auto w-full" style={{ maxWidth: 1400, padding: "20px 16px 60px" }}>
              <SupervisorGate what={section.label} onIn={(u) => setSupervisor(u)} />
            </div>
          ) : (
            /* A supervisor-gated section is told who unlocked it, so a
               deletion is attributed to the person who authorised it. */
            <Body who={who} tab={tab} onBusy={setBusy} supervisor={supervisor}
              go={go}
              focus={focus?.section === section.key ? focus.what : null}
              onClearFocus={clearFocus} />
          )}
        </main>
      </div>

      {phone && moreOpen && (
        <div role="dialog" aria-modal="true" aria-label="All pages" className="no-print"
          style={{ position: "fixed", top: 0, left: 0, right: 0,
            bottom: "calc(68px + env(safe-area-inset-bottom))", zIndex: 44,
            background: C.paper, overflowY: "auto", padding: "14px 14px 24px" }}>
          <div style={{ fontFamily: FB, fontSize: 22, fontWeight: 700, color: C.green900,
            margin: "4px 4px 12px" }}>Everything else</div>
          {moreRows.map((m) => (
            <button key={m.key} type="button" onClick={() => open(m.key)}
              style={{ display: "flex", alignItems: "center", gap: 14, width: "100%",
                minHeight: 62, padding: "0 16px", marginBottom: 8, borderRadius: 12,
                background: "#fff", border: `1px solid ${C.line}`, cursor: "pointer",
                fontFamily: FB, fontSize: 18, fontWeight: 600, color: C.ink, textAlign: "left" }}>
              <span style={{ color: C.green700 }}><Icon name={m.icon} size={24} /></span>
              <span style={{ flex: 1 }}>{m.label}</span>
              {m.locked && <Icon name="lock" size={18} style={{ color: C.muted }} />}
              {m.badge && (
                <span aria-hidden="true" style={{ fontSize: 14, fontWeight: 700, borderRadius: 12,
                  padding: "2px 10px", background: m.badge.red ? "#FDECEA" : "#EEF2F5",
                  color: m.badge.red ? C.pull : C.muted }}>{m.badge.v}</span>
              )}
              <Icon name="chevron" size={20} style={{ color: C.muted }} />
            </button>
          ))}
          <button type="button" onClick={() => { setMoreOpen(false); onSwitchUser(); }}
            style={{ width: "100%", minHeight: 56, marginTop: 10, borderRadius: 12,
              background: "transparent", border: `1px dashed ${C.line}`, cursor: "pointer",
              fontFamily: FB, fontSize: 16, fontWeight: 600, color: C.muted }}>
            Switch user{name ? ` (${name})` : ""}
          </button>
        </div>
      )}

      {phone && (
        <nav aria-label="Phone menu" className="no-print"
          style={{ position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 45,
            background: "#fff", borderTop: `1px solid ${C.line}`,
            boxShadow: "0 -2px 12px rgba(12,42,27,0.08)",
            display: "grid", gridTemplateColumns: "repeat(5, 1fr)",
            paddingBottom: "env(safe-area-inset-bottom)" }}>
          {[...PHONE_BAR, { key: "more", label: "More", icon: "more" }].map((b) => {
            const on = b.key === "more" ? (moreOpen || !inBar) : (!moreOpen && section.key === b.key);
            const badge = b.badge ? badges[b.badge] : null;
            return (
              <button key={b.key} type="button"
                aria-current={on ? "page" : undefined}
                onClick={() => (b.key === "more" ? setMoreOpen((v) => !v) : open(b.key))}
                style={{ position: "relative", minHeight: 68, display: "flex", flexDirection: "column",
                  alignItems: "center", justifyContent: "center", gap: 4, cursor: "pointer",
                  background: on ? "#E6EEE9" : "transparent", border: "none",
                  borderTop: `3px solid ${on ? C.green700 : "transparent"}`,
                  color: on ? C.green700 : "#475569", fontFamily: FB, fontSize: 13,
                  fontWeight: on ? 700 : 600 }}>
                <Icon name={b.icon} size={26} />
                {b.label}
                {badge && (
                  <span aria-hidden="true" style={{ position: "absolute", top: 7, left: "calc(50% + 7px)",
                    minWidth: 20, height: 20, padding: "0 6px", borderRadius: 10,
                    background: badge.red ? C.pull : C.green700, color: "#fff",
                    fontSize: 11.5, fontWeight: 700, lineHeight: "20px", textAlign: "center" }}>
                    {badge.v}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
