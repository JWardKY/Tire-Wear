import React, { useState, useEffect, useMemo, useCallback } from "react";
import { C, FD, FM } from "./theme.js";
import {
  todayISO, fmtDate, nf, Modal, Btn, Field, SectionLabel,
  inp, th, td, linkBtn,
} from "./ui.jsx";
import * as shop from "./shopData.js";
import { actorFor, readUnlock } from "./identity.js";
import { sayOffline } from "./dbError.js";
import { DvirThumb, dvirLine } from "./DvirPhoto.jsx";
import { archivedWait, ARCHIVE_AFTER_DAYS } from "./dashboardRules.js";

/* ── The Defects section ──────────────────────────────────────────
   A defect is something wrong with a truck: today entered by hand,
   later mirrored from Motive DVIR by the sync in step 5. The shop's
   job is the three-step loop — see it, claim it, mark it repaired.

   Ordering is the point of the Open list. A major write-up comes
   before everything else, then oldest first: a fault a driver called
   major outranks a broken mirror, however long the mirror has been
   broken.

   What the app does NOT do is call a truck out of service. That phrase
   means a roadside inspector's order, and all we have is Motive's word
   for how the driver typed the defect. Saying "major defect" is the
   same information without the app claiming a status it is in no
   position to declare. */

const SEVERITY = [
  ["minor", "Minor"],
  ["major", "Major"],
];

const CATEGORIES = [
  "Brakes", "Tires & wheels", "Lights", "Steering", "Suspension",
  "Engine", "Transmission", "Air system", "Body & glass", "Coupling",
  "Exhaust", "Cab & interior", "Fluid leak", "Other",
];

function rank(d) {
  return [
    d.safety === "unsafe" ? 0 : 1,
    d.severity === "major" ? 0 : 1,
    d.firstReported || "9999-99-99",
  ];
}

const byUrgency = (a, b) => {
  const ra = rank(a), rb = rank(b);
  for (let i = 0; i < ra.length; i++) {
    if (ra[i] < rb[i]) return -1;
    if (ra[i] > rb[i]) return 1;
  }
  return 0;
};

const daysOld = (iso) => {
  if (!iso) return null;
  const then = new Date(iso + "T00:00:00");
  return Math.max(0, Math.round((Date.now() - then.getTime()) / 86400000));
};

export default function DefectsSection({ who, tab, onBusy, focus, onClearFocus }) {
  const [ready, setReady] = useState(false);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [defects, setDefects] = useState([]);
  const [dvirs, setDvirs] = useState(new Map());
  /* Signed links to the drivers' photos, by storage path. */
  const [photos, setPhotos] = useState(new Map());
  const [vehicles, setVehicles] = useState([]);
  const [adding, setAdding] = useState(false);
  const [repairing, setRepairing] = useState(null);
  const [q, setQ] = useState("");
  const [showArchived, setShowArchived] = useState(false);

  const reload = useCallback(async () => {
    /* The Motive side is read alongside, not instead of: if that table
       cannot be read the board still works, it just stops saying what
       Motive has been told. */
    const [d, v, dv] = await Promise.all([
      shop.listDefects(),
      shop.listVehicles(),
      shop.listDefectDvirs().catch(() => new Map()),
    ]);
    setDefects(d);
    setVehicles(v);
    setDvirs(dv);
    /* After the board, and allowed to fail: a photo is a help, not
       something the list waits for. */
    shop.dvirPhotoLinks(d.filter((x) => x.state !== "closed").map((x) => x.photoPath))
      .then(setPhotos).catch(() => {});
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await reload();
      } catch (e) {
        setErr(sayOffline(e, "load")
          || `Could not load the defect list — ${e.message || e}`);
      }
      setReady(true);
    })();
  }, [reload]);

  useEffect(() => {
    onBusy?.(busy);
    return () => onBusy?.(false);
  }, [busy, onBusy]);

  /* Read at the moment of the act, never cached. The badge on this
     browser says which tablet it is; the PIN says who is holding it,
     and on a shop tablet those are different people. Claiming or
     repairing against the badge put the office's email on somebody
     else's work — and sent it to Motive as the mechanic's name. */
  const actorNow = useCallback(() => actorFor(who), [who]);

  const run = useCallback(async (fn) => {
    setBusy(true);
    try {
      await fn();
      await reload();
      setErr(null);
    } catch (e) {
      setErr(sayOffline(e) || `That did not save — ${e.message || e}`);
    } finally {
      setBusy(false);
    }
  }, [reload]);

  /* Waiting on Motive is split in two: the ones still worth chasing,
     and the ones archived for waiting over 30 days (dashboardRules.js). */
  const [shown, archived] = useMemo(() => {
    const s = q.trim().toLowerCase();
    const wantRepaired = tab === "repaired";
    const wantClosed = tab === "closed";
    const all = defects
      .filter((d) => (wantClosed
        ? d.state === "closed"
        : d.state !== "closed" && (d.state === "repaired") === wantRepaired))
      .filter((d) => !FOCUS[focus] || FOCUS[focus].keep(d, who))
      .filter((d) => !s || `${d.unit} ${d.category} ${d.note} ${d.driver}`.toLowerCase().includes(s))
      .sort(wantRepaired
        /* Oldest repair first, not newest: the one that has sat longest
           waiting for somebody to close it in Motive is the problem. */
        ? (a, b) => String(a.repairedAt || "").localeCompare(String(b.repairedAt || ""))
        : wantClosed
        ? (a, b) => String(b.closedAt || "").localeCompare(String(a.closedAt || ""))
        : byUrgency);
    if (!wantRepaired) return [all, []];
    const now = Date.now();
    return [all.filter((d) => !archivedWait(d, now)), all.filter((d) => archivedWait(d, now))];
  }, [defects, tab, q, focus, who]);

  const live = defects.filter((d) => d.state !== "closed");
  const openCount = live.filter((d) => d.state !== "repaired").length;
  const unsafeCount = live.filter((d) => d.state !== "repaired" && d.safety === "unsafe").length;

  const row = (d) => (
    <DefectRow key={d.id} d={d} who={who} busy={busy} dvir={dvirs.get(d.id)}
      photo={photos.get(d.photoPath)}
      onClaim={() => run(() => shop.claimDefect(d.id, actorNow()))}
      onRelease={() => run(() => shop.releaseDefect(d.id))}
      onRepair={() => setRepairing(d)}
      onReopen={() => run(() => shop.reopenDefect(d.id))}
      onPriority={(p) => run(() => shop.setDefectPriority(d.id, p))} />
  );

  if (!ready) return <div style={{ padding: 40, color: C.muted }}>Loading defects…</div>;

  return (
    <>
      {err && (
        <div style={{ background: "#FDECEA", color: C.pull, borderBottom: `1px solid ${C.pull}33`,
          padding: "10px 20px", fontSize: 13, fontWeight: 600 }}>{err}</div>
      )}

      <div className="mx-auto w-full" style={{ maxWidth: 1400, padding: "20px 16px 60px" }}>
        <div className="flex flex-wrap items-center justify-between gap-3"
          style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 8,
            padding: "12px 16px", marginBottom: 16 }}>
          <div>
            <div style={{ fontFamily: FD, fontSize: 22, fontWeight: 700, color: C.green900,
              lineHeight: 1.1 }}>
              {tab === "closed"
                ? `${shown.length} closed in Motive`
                : tab === "repaired"
                  ? `${shown.length} repaired — waiting to be closed in Motive`
                  : `${openCount} open defect${openCount === 1 ? "" : "s"}`}
            </div>
            <div style={{ fontSize: 12.5, color: C.muted, marginTop: 2 }}>
              {tab === "closed"
                ? "Closed by a Motive sync, most recent first. Nothing here can reopen one."
                : tab === "repaired"
                ? "Longest wait first. Nothing here closes a DVIR."
                : unsafeCount
                  ? `${unsafeCount} ${unsafeCount === 1 ? "is" : "are"} a major write-up.`
                  : "Major write-ups first, then oldest."}
            </div>
          </div>
          <div className="flex flex-wrap items-center" style={{ gap: 8 }}>
            <input value={q} onChange={(e) => setQ(e.target.value)}
              placeholder="Find a truck or a fault" className="phone-full"
              style={{ ...inp, width: 220 }} />
            <Btn className="phone-full" onClick={() => setAdding(true)}>Log a defect</Btn>
          </div>
        </div>

        {FOCUS[focus] && <FocusChip label={FOCUS[focus].label} count={shown.length}
          onClear={onClearFocus} />}

        {tab === "repaired" && shown.length > 0 && <AwaitingClose rows={shown} dvirs={dvirs} />}
        {tab === "closed" && shown.length > 0 && <ClosedNote />}

        {shown.length === 0 && archived.length === 0 ? (
          <Empty tab={tab} q={q} />
        ) : shown.length === 0 ? (
          <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 8,
            padding: "16px 18px", fontSize: 14, color: C.muted }}>
            Nothing repaired in the last {ARCHIVE_AFTER_DAYS} days is waiting on Motive.
          </div>
        ) : (
          <div className="grid gap-2">
            {shown.map(row)}
          </div>
        )}

        {archived.length > 0 && (
          <div data-archived style={{ marginTop: 18 }}>
            <button type="button" onClick={() => setShowArchived((v) => !v)}
              aria-expanded={showArchived}
              style={{ width: "100%", minHeight: 48, textAlign: "left", cursor: "pointer",
                background: C.paper, border: `1px dashed ${C.line}`, borderRadius: 8,
                padding: "10px 14px", color: C.ink }}>
              <span style={{ fontFamily: FD, fontSize: 15, fontWeight: 700, color: C.green900 }}>
                {showArchived ? "▾" : "▸"} Archived — {archived.length} waited over {ARCHIVE_AFTER_DAYS} days
              </span>
              <span style={{ display: "block", fontSize: 12.5, color: C.muted, marginTop: 2 }}>
                Off the list and out of the counts. Still repaired, and still closes if Motive closes it.
              </span>
            </button>
            {showArchived && (
              <div className="grid gap-2" style={{ marginTop: 8, opacity: 0.85 }}>
                {archived.map(row)}
              </div>
            )}
          </div>
        )}
      </div>

      {adding && (
        <AddDefectDialog vehicles={vehicles} busy={busy}
          onClose={() => setAdding(false)}
          onSave={async (d) => { await run(() => shop.addDefect(d, who)); setAdding(false); }} />
      )}
      {repairing && (
        <RepairDialog d={repairing} busy={busy} actor={actorNow()}
          onClose={() => setRepairing(null)}
          onSave={async (r) => {
            await run(() => shop.repairDefect(repairing.id, r, actorNow()));
            setRepairing(null);
          }} />
      )}
    </>
  );
}

/* Arrived here by tapping a number on the Now board. The tile said
   "17 units with a major defect", so this list has to be those seventeen and
   nothing else, or the number was a lie. */
/* `focus` stays a plain string, the way the Now board's tiles send it.
   "mine" resolves against whoever is PIN'd in here rather than being
   handed a name, so it cannot go stale between the tap and the render. */
const FOCUS = {
  mine: {
    label: "Claimed by you",
    keep: (d, who) => {
      const u = readUnlock(who);
      const names = [u?.name, u?.email, who].filter(Boolean);
      return !!d.claimedBy && names.includes(d.claimedBy);
    },
  },
  unsafe: {
    label: "Major defect",
    keep: (d) => d.safety === "unsafe",
  },
  stale: {
    label: "Open over a week",
    keep: (d) => {
      const first = String(d.firstReported || "").slice(0, 10);
      if (!first) return false;
      return first < new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    },
  },
};

function Empty({ tab, q }) {
  return (
    <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 8, padding: 28 }}>
      <div style={{ fontFamily: FD, fontSize: 22, fontWeight: 700, color: C.green900 }}>
        {q ? "Nothing matches that"
          : tab === "closed" ? "Nothing closed yet"
          : tab === "repaired" ? "Nothing repaired yet" : "No open defects"}
      </div>
      <p style={{ fontSize: 14, color: C.muted, marginTop: 6, maxWidth: 620, lineHeight: 1.55 }}>
        {q
          ? "Try a truck number, or part of what is wrong with it."
          : tab === "closed"
            ? "A defect lands here when a Motive sync stops reporting it. Nothing in this app closes a DVIR."
          : tab === "repaired"
            ? "Defects show up here once someone marks them repaired, with who did it and how long it took."
            : "Log one with the button above. Once the Motive sync is wired up, open DVIR faults from the drivers' inspections will land here on their own."}
      </p>
    </div>
  );
}

function Badge({ tone, children }) {
  const c = tone === "bad" ? C.pull : tone === "warn" ? C.watch : C.muted;
  return (
    <span style={{ display: "inline-block", fontFamily: FD, fontSize: 11.5, fontWeight: 600,
      letterSpacing: "0.07em", textTransform: "uppercase", padding: "3px 8px", borderRadius: 3,
      background: c + "1A", color: c, border: `1px solid ${c}44`, whiteSpace: "nowrap" }}>
      {children}
    </span>
  );
}

function DefectRow({ d, who, busy, dvir, photo, onClaim, onRelease, onRepair, onReopen, onPriority }) {
  const age = daysOld(d.firstReported);
  const mine = d.claimedBy && who && d.claimedBy.toLowerCase() === who.toLowerCase();
  const repaired = d.state === "repaired";

  return (
    <div style={{ background: C.card, borderRadius: 8, padding: "12px 14px",
      border: `1px solid ${d.safety === "unsafe" && !repaired ? C.pull + "66" : C.line}`,
      borderLeft: `4px solid ${repaired ? C.good
        : d.safety === "unsafe" ? C.pull
        : d.severity === "major" ? C.watch : C.line}` }}>
      <div className="flex flex-wrap items-start justify-between" style={{ gap: 10 }}>
        <DvirThumb url={photo} label={`${d.unit} — ${d.category || "defect"}`} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="flex flex-wrap items-center" style={{ gap: 8 }}>
            <span style={{ fontFamily: FM, fontWeight: 600, fontSize: 15, color: C.green900 }}>
              {d.unit}
            </span>
            <span style={{ fontSize: 14, fontWeight: 600, color: C.ink }}>
              {d.category || "Uncategorised"}
            </span>
            {/* One fact, one badge. The Motive sync sets safety and
                severity from the same bit — a DVIR defect typed major —
                so a synced fault used to carry a red "Out of service"
                and an orange "Major" side by side saying the same
                thing. The second only appears on a hand-logged fault
                somebody marked major but still safe to run. */}
            {d.safety === "unsafe" && !repaired && <Badge tone="bad">Major defect</Badge>}
            {d.severity === "major" && d.safety !== "unsafe" && !repaired
              && <Badge tone="warn">Major</Badge>}
            {d.priority === "high" && !repaired && <Badge tone="warn">Priority</Badge>}
            {d.source === "motive" && <Badge>DVIR</Badge>}
            {d.count > 1 && <Badge>Reported {d.count}×</Badge>}
          </div>

          {d.note && (
            <div style={{ fontSize: 13.5, color: C.ink, marginTop: 5, lineHeight: 1.5 }}>
              {d.note}
            </div>
          )}

          <div style={{ fontFamily: FM, fontSize: 11, color: C.muted, marginTop: 5 }}>
            {repaired ? (
              <>
                repaired {fmtDate(String(d.repairedAt || "").slice(0, 10))} by {d.repairedBy}
                {daysWaiting(d) != null && (
                  <span style={{ color: daysWaiting(d) >= 7 ? C.pull : C.muted,
                                 fontWeight: daysWaiting(d) >= 7 ? 700 : 400 }}>
                    {" · "}
                    {daysWaiting(d) === 0 ? "today"
                      : `${daysWaiting(d)} day${daysWaiting(d) === 1 ? "" : "s"} waiting on Motive`}
                  </span>
                )}
                {d.repairHours != null ? ` · ${nf(d.repairHours, 1)} h` : ""}
                {d.workOrder ? ` · ${d.workOrder}` : ""}
              </>
            ) : (
              <>
                reported {d.source === "motive" ? dvirLine(d) : fmtDate(d.firstReported)}
                {age != null ? ` · ${age} day${age === 1 ? "" : "s"} old` : ""}
                {d.source !== "motive" && d.driver ? ` · ${d.driver}` : ""}
                {d.state === "claimed" ? ` · claimed by ${d.claimedBy}` : ""}
              </>
            )}
          </div>

          {repaired && d.repairNote && (
            <div style={{ fontSize: 12.5, color: C.muted, marginTop: 4, lineHeight: 1.5 }}>
              {d.repairNote}
            </div>
          )}

          {repaired && dvir && <MotiveLine dvir={dvir} />}
        </div>

        <div className="flex flex-wrap items-center defect-actions" style={{ gap: 8 }}>
          {repaired ? (
            <Btn tone="ghost" disabled={busy} onClick={onReopen}>Reopen</Btn>
          ) : (
            <>
              {d.state === "open" && (
                <>
                  <button onClick={() => onPriority(d.priority === "high" ? "" : "high")}
                    disabled={busy} className="text-link" style={{ ...linkBtn, fontSize: 12.5, color: C.muted }}>
                    {d.priority === "high" ? "Clear priority" : "Flag priority"}
                  </button>
                  <Btn tone="ghost" disabled={busy} onClick={onClaim}>Claim</Btn>
                </>
              )}
              {d.state === "claimed" && !mine && (
                <span style={{ fontFamily: FM, fontSize: 11, color: C.muted }}>
                  with {d.claimedBy}
                </span>
              )}
              {d.state === "claimed" && (
                <Btn tone="ghost" disabled={busy} onClick={onRelease}>Release</Btn>
              )}
              <Btn disabled={busy} onClick={onRepair}>Mark repaired</Btn>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function AddDefectDialog({ vehicles, busy, onClose, onSave }) {
  const [f, setF] = useState({
    unit: "", category: "", note: "", driver: "", location: "",
    severity: "minor", safety: "safe", date: todayISO(),
  });
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const veh = vehicles.find((v) => v.num === f.unit);
  const ok = f.unit && f.category && f.note.trim();

  return (
    <Modal title="Log a defect" sub="Something wrong with a truck" onClose={onClose} width={560}>
      <div className="grid gap-3" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <Field label="Truck">
          <select value={f.unit} onChange={set("unit")} style={inp}>
            <option value="">Choose a truck…</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.num}>{v.num} — {v.make} {v.model}</option>
            ))}
          </select>
        </Field>
        <Field label="What is wrong">
          <select value={f.category} onChange={set("category")} style={inp}>
            <option value="">Choose…</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <div style={{ gridColumn: "1 / -1" }}>
          <Field label="Describe it">
            <textarea value={f.note} onChange={set("note")} rows={3}
              placeholder="What you saw, and where on the truck"
              style={{ ...inp, resize: "vertical", lineHeight: 1.5 }} />
          </Field>
        </div>
        <Field label="Severity">
          <select value={f.severity} onChange={set("severity")} style={inp}>
            {SEVERITY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <Field label="Can it run?">
          <select value={f.safety} onChange={set("safety")} style={inp}>
            <option value="safe">Yes — safe to run</option>
            <option value="unsafe">No — major defect</option>
          </select>
        </Field>
        <Field label="Reported by">
          <input value={f.driver} onChange={set("driver")} placeholder="Driver or mechanic"
            style={inp} />
        </Field>
        <Field label="Date">
          <input type="date" value={f.date} onChange={set("date")} style={inp} />
        </Field>
      </div>

      {f.safety === "unsafe" && (
        <p style={{ fontSize: 12.5, color: C.pull, marginTop: 12, lineHeight: 1.5, fontWeight: 600 }}>
          Marked a major defect, this goes to the top of the list ahead of everything else.
        </p>
      )}

      <div className="flex justify-end mt-4" style={{ gap: 8 }}>
        <Btn tone="ghost" onClick={onClose}>Cancel</Btn>
        <Btn disabled={busy || !ok}
          onClick={() => onSave({ ...f, note: f.note.trim(), vehId: veh ? veh.id : null })}>
          Log defect
        </Btn>
      </div>
    </Modal>
  );
}

function RepairDialog({ d, busy, actor, onClose, onSave }) {
  const [f, setF] = useState({ note: "", hours: "", workOrder: d.workOrder || "" });
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

  return (
    <Modal title="Mark repaired" sub={`${d.unit} · ${d.category || "Uncategorised"}`}
      onClose={onClose} width={520}>
      {d.note && (
        <div style={{ background: C.paper, border: `1px solid ${C.lineSoft}`, borderRadius: 6,
          padding: "10px 12px", fontSize: 13.5, color: C.ink, lineHeight: 1.5, marginBottom: 14 }}>
          {d.note}
        </div>
      )}
      {/* Said out loud, because this name goes on the DVIR in Motive.
          Somebody signing a repair under the wrong name should find out
          here rather than after it has left the building. */}
      <div style={{ fontSize: 12.5, color: C.muted, marginBottom: 12 }}>
        Recorded as <b style={{ color: C.ink }}>{actor}</b>
        {actor && actor.includes("@")
          ? " — sign in on the Timecard tab with your PIN and it will use your name."
          : ""}
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <div style={{ gridColumn: "1 / -1" }}>
          <Field label="What was done">
            <textarea value={f.note} onChange={set("note")} rows={3} autoFocus
              placeholder="The fix, and any parts used"
              style={{ ...inp, resize: "vertical", lineHeight: 1.5 }} />
          </Field>
        </div>
        <Field label="Hours">
          <input type="number" step="0.25" min="0" value={f.hours} onChange={set("hours")}
            placeholder="optional" style={{ ...inp, fontFamily: FM }} />
        </Field>
        <Field label="Work order">
          <input value={f.workOrder} onChange={set("workOrder")} placeholder="optional"
            style={{ ...inp, fontFamily: FM }} />
        </Field>
      </div>
      <div className="flex justify-end mt-4" style={{ gap: 8 }}>
        <Btn tone="ghost" onClick={onClose}>Cancel</Btn>
        <Btn disabled={busy} onClick={() => onSave(f)}>Mark repaired</Btn>
      </div>
    </Modal>
  );
}

/* ── Repaired, and what Motive has been told ──────────────────────
   Jason's rule 1 used to be that nothing here touches Motive at all.
   That changed twice: marking a defect repaired now sends the repair to
   the DVIR with the mechanic's name and note on it, and a defect closes
   here when Motive stops calling it open.

   What did not change is that Motive stays the record. This app never
   decides on its own that a fault is finished — it says what it sent and
   when, and a row whose send has not landed is shown as not landed
   rather than quietly counted as done. Somebody still signs the DVIR in
   Motive; a signature is a person's, and nothing here forges one. */

export function daysWaiting(d) {
  if (!d.repairedAt) return null;
  const then = new Date(d.repairedAt);
  if (isNaN(then)) return null;
  return Math.max(0, Math.floor((Date.now() - then.getTime()) / 86400000));
}

/* One line under a repaired defect saying where the write-back got to.
   Three states, and the failure is the one that has to be visible:
   silence on a failed send is how a fault ends up open in Motive and
   finished here. */
function MotiveLine({ dvir }) {
  const done = dvir.sent >= dvir.total && dvir.total > 0;
  const failed = dvir.failed > 0;
  const tone = failed ? C.pull : done ? C.good : C.muted;
  return (
    <div style={{ fontFamily: FM, fontSize: 11, color: tone, marginTop: 4 }}>
      {failed
        ? `Motive would not take this${dvir.error ? ` — ${dvir.error}` : ""}`
        : done
          ? `sent to Motive${dvir.by ? ` as ${dvir.by}` : ""}`
          : dvir.sent > 0
            ? `sent to Motive on ${dvir.sent} of ${dvir.total} DVIRs`
            : "not sent to Motive yet"}
    </div>
  );
}

function AwaitingClose({ rows, dvirs }) {
  const waits = rows.map(daysWaiting).filter((n) => n != null);
  const oldest = waits.length ? Math.max(...waits) : 0;
  const stale = waits.filter((n) => n >= 7).length;

  const seen = rows.map((r) => dvirs?.get(r.id)).filter(Boolean);
  const sent = seen.filter((v) => v.total > 0 && v.sent >= v.total).length;
  const failed = seen.filter((v) => v.failed > 0).length;
  /* Repairs we hold that Motive has not been told about, for whatever
     reason — the switch is off, a send has not run yet, a defect
     imported before any of this existed. Counted rather than assumed. */
  const unsent = rows.length - sent - failed;

  return (
    <div style={{ background: C.card, border: `1px solid ${stale || failed ? C.watch : C.line}`,
      borderLeft: `4px solid ${failed ? C.pull : stale ? C.watch : C.line}`,
      borderRadius: 8, padding: "12px 16px", marginBottom: 12 }}>
      <div className="flex flex-wrap items-baseline" style={{ gap: 14 }}>
        <span style={{ fontFamily: FD, fontSize: 15, fontWeight: 700, color: C.green900 }}>
          {rows.length} repaired
        </span>
        {sent > 0 && (
          <span style={{ fontFamily: FM, fontSize: 13, color: C.muted }}>
            {sent} sent to Motive
          </span>
        )}
        {unsent > 0 && (
          <span style={{ fontFamily: FM, fontSize: 13, color: C.muted }}>
            {unsent} not sent
          </span>
        )}
        {failed > 0 && (
          <span style={{ fontSize: 13, color: C.pull, fontWeight: 700 }}>
            {failed} Motive refused
          </span>
        )}
        {oldest > 0 && (
          <span style={{ fontFamily: FM, fontSize: 13,
            color: oldest >= 7 ? C.pull : C.muted, fontWeight: oldest >= 7 ? 700 : 400 }}>
            oldest {oldest} day{oldest === 1 ? "" : "s"}
          </span>
        )}
        {stale > 0 && (
          <span style={{ fontSize: 13, color: C.pull, fontWeight: 600 }}>
            {stale} over a week
          </span>
        )}
      </div>
      <p style={{ fontSize: 12.5, color: C.muted, margin: "6px 0 0", maxWidth: 760,
        lineHeight: 1.55 }}>
        Marking a defect repaired takes it off the mechanic’s list and sends the repair
        to the Motive DVIR under the name of whoever fixed it. It does not sign the
        DVIR — a signature is a person’s, and somebody still signs it in Motive. These
        drop off this list once Motive says the fault is dealt with.
      </p>
    </div>
  );
}

/* Closed by Motive, and only by Motive. Kept visible rather than hidden
   because "what happened to that fault" is a question an auditor asks,
   and because a defect vanishing without trace is how people stop
   trusting a board. */
function ClosedNote() {
  return (
    <div style={{ background: C.card, border: `1px solid ${C.line}`,
      borderLeft: `4px solid ${C.good}`, borderRadius: 8,
      padding: "12px 16px", marginBottom: 12 }}>
      <div style={{ fontFamily: FD, fontSize: 15, fontWeight: 700, color: C.green900 }}>
        Closed in Motive
      </div>
      <p style={{ fontSize: 12.5, color: C.muted, margin: "6px 0 0", maxWidth: 760,
        lineHeight: 1.55 }}>
        These closed because Motive stopped calling the defect open — whether somebody
        resolved it in the Motive app or the repair went up from here. That is the only
        way a defect closes: Motive owns whether a fault is dealt with, and this board
        only ever agrees with it. Who repaired it and what they wrote is kept. If the
        same fault comes back it arrives as a new defect with its own number rather than
        reopening this one, so the record of the first repair stays intact.
      </p>
    </div>
  );
}

/* Says why the list is shorter than the tab claims, and how to widen it.
   A filter you arrived at by tapping a number elsewhere has to announce
   itself — otherwise the next person to pick up the tablet is looking at
   a filtered board with no idea it is filtered. */
function FocusChip({ label, count, onClear }) {
  return (
    <div className="flex flex-wrap items-center"
      style={{ gap: 10, background: C.card, border: `1px solid ${C.line}`,
        borderLeft: `4px solid ${C.green700}`, borderRadius: 8,
        padding: "10px 14px", marginBottom: 12 }}>
      <span style={{ fontFamily: FD, fontSize: 13.5, fontWeight: 700,
        letterSpacing: "0.04em", textTransform: "uppercase", color: C.green900 }}>
        {label}
      </span>
      <span style={{ fontSize: 13, color: C.muted }}>
        {count} shown · you tapped this on the shop board
      </span>
      <button onClick={onClear} className="text-link" style={{ ...linkBtn, fontSize: 13, marginLeft: "auto" }}>
        Show all
      </button>
    </div>
  );
}
