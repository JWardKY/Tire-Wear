import React, { useState, useEffect, useMemo, useCallback } from "react";
import { C, FD, FM } from "./theme.js";
import { fmtDate, nf, toCSV, Btn, Field, Modal, SectionLabel, inp, th, td, tdNum, linkBtn } from "./ui.jsx";
import * as buy from "./purchasingData.js";
import * as setup from "./setupData.js";
import * as parts from "./partsData.js";
import { sayOffline } from "./dbError.js";
import { packet } from "./workOrderPage.js";
import SlipScanDialog, { SlipsOnOrder } from "./SlipScan.jsx";
import { DvirOnOrder } from "./DvirPhoto.jsx";
import { OrderPhotos } from "./ShopPhotos.jsx";
import { usePhone } from "./usePhone.js";
import { actionsFor, isClosed, formOf, whyNotSaveable, changesOf, sayChanges, PRIORITIES,
  whyNotCancelled, netParts, correctionOf, whyNotFixed } from "./workOrderEdit.js";

/* ── Work ─────────────────────────────────────────────────────────
   Two views over the same shop.

   Work orders turns every open defect into a numbered job somebody can
   be put on. Opening one is idempotent, so the board can ask for a
   number on every load without a truck collecting four of them for one
   fault.

   A job does not have to come from a defect. Plenty of shop work never
   gets written up on a DVIR — a scheduled swap, something a foreman
   decided on, work on a truck that is not even ours. NEW WORK ORDER
   opens one directly, and from there it is the same numbered job as any
   other: assign it, issue parts to it, book hours against it.

   Work history is every event, from a view over the real tables rather
   than an audit log somebody has to remember to write to. A hand-kept
   audit trail drifts the first time a code path forgets it, and then it
   is worse than nothing because people trust it. */

const PRIORITY = { now: 0, today: 1, normal: 2 };
const PRIO_LABEL = { now: "Now", today: "Today", normal: "Normal" };
const KINDS = [
  ["all", "All work"], ["defect", "Defects"], ["hours", "Hours"],
  ["parts", "Parts"], ["pm", "Services"], ["tires", "Tires"], ["order", "Orders"],
];

export default function WorkSection({ who, tab, onBusy, focus, onClearFocus }) {
  const [err, setErr] = useState("");
  const run = useCallback(async (fn) => {
    onBusy?.(true); setErr("");
    try { await fn(); } catch (e) { setErr(sayOffline(e) || e.message || String(e)); }
    finally { onBusy?.(false); }
  }, [onBusy]);

  /* The same centred column every section sits in, so the page lines
     up under the header and its title rather than starting at the
     window's edge. */
  return (
    <div className="mx-auto w-full" style={{ maxWidth: 1400, padding: "20px 16px 60px" }}>
      {err && <div style={{ background: C.pull, color: "#fff", padding: "8px 12px",
                            borderRadius: 4, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      {tab === "history"
        ? <History />
        : <Orders who={who} run={run} setErr={setErr}
            focusWo={focus?.wo || null} onClearFocus={onClearFocus} />}
    </div>
  );
}

/* ── Work orders ───────────────────────────────────────────────── */

function Orders({ who, run, setErr, focusWo, onClearFocus }) {
  const [wos, setWos] = useState([]);
  /* Which filter the list on screen was loaded for. The focus below
     must not judge a list that belongs to the previous filter. */
  const [loadedFor, setLoadedFor] = useState(null);
  const [roster, setRoster] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [filter, setFilter] = useState("live");
  const phone = usePhone();
  const [closing, setClosing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [issuing, setIssuing] = useState(null);
  /* The order a slip is being photographed onto, and a file dropped on
     the order's page to scan straight away. */
  const [scanning, setScanning] = useState(null);
  const [scanFile, setScanFile] = useState(null);
  /* The order-page dialogs: edit, hold, cancel, reopen. */
  const [editing, setEditing] = useState(null);
  const [holding, setHolding] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [reopening, setReopening] = useState(null);
  /* A part on an order being put right: { w, part }. */
  const [fixing, setFixing] = useState(null);
  /* The order somebody is reading, as a page of its own. The board
     used to open a strip under the row with the parts and hours on it,
     which answered "what has it cost" and nothing else — not what is
     wrong with the truck, not what has already been tried, not who has
     been on it. And it could not be printed, which is what a shop
     actually does with a job: put it on the dash and write on it. */
  const [open, setOpen] = useState(null);
  /* Bumped after a part is issued. Lines is keyed on it, so a row that
     was already expanded refetches instead of showing the shelf as it
     was a moment ago. */
  const [linesNonce, setLinesNonce] = useState(0);
  const [synced, setSynced] = useState(null);

  const load = useCallback(async () => {
    const states = filter === "all" ? null
      : filter === "live" ? ["open", "in progress"] : [filter];
    const [w, r, v] = await Promise.all([
      buy.listWorkOrders(states), setup.listRoster(), setup.listVehicles(),
    ]);
    setWos(w); setLoadedFor(filter); setRoster(r.filter((m) => m.active));
    setVehicles(v.filter((x) => x.active));
  }, [filter]);

  useEffect(() => { load(); }, [load]);

  /* An order whose state an action just changed may no longer match the
     filter — close one while looking at "Open and in progress", reopen
     one while looking at "Done". The page would vanish out from under
     the person who pressed the button, so the filter widens instead. */
  const keepVisible = (state) => {
    const inFilter = filter === "all"
      || (filter === "live" ? ["open", "in progress"].includes(state) : filter === state);
    if (!inFilter) setFilter("all");
  };

  /* Every open defect gets a number the first time this is opened.
     Idempotent, so running it again costs nothing and changes nothing. */
  const sync = () => run(async () => {
    const r = await buy.syncDefectWorkOrders(who);
    setSynced(r);
    await load();
  });

  const shown = useMemo(
    () => [...wos].sort((a, b) =>
      (PRIORITY[a.priority] ?? 9) - (PRIORITY[b.priority] ?? 9) ||
      b.wo.localeCompare(a.wo)), [wos]);

  /* Arrived from somebody tapping a job on their own worklist. The row
     opens itself rather than leaving them to find one number in sixty,
     and the filter widens if the order is not in the current one — a
     job somebody was sent to and cannot see reads as a bug. */
  useEffect(() => {
    /* Wait for the list of the filter now showing. Widening the filter
       re-ran this against the list still on screen — the narrower one
       — found nothing again, and gave up before the wider list had
       loaded: a tap on a done order from a truck's file landed on the
       list instead of the order. */
    if (!focusWo || loadedFor !== filter) return;
    const hit = wos.find((w) => w.wo === focusWo);
    if (hit) { setOpen(hit.id); onClearFocus?.(); }
    else if (filter !== "all") setFilter("all");
    /* Widened as far as it goes and still not there. Clearing rather
       than retrying every render: a focus that cannot be satisfied is
       finished, not pending. */
    else onClearFocus?.();
  }, [focusWo, wos, filter, loadedFor, onClearFocus]);

  /* The Parts and Done dialogs, drawn on whichever page is showing. They
     used to be drawn only under the list, so on an order's own page
     PARTS and DONE set the dialog open and nothing ever drew it — the
     buttons did nothing at all. */
  const dialogs = (
    <>
      {issuing && (
        <IssuePartsDialog w={issuing} who={who}
          onClose={() => setIssuing(null)}
          onDone={() => {
            setOpen(issuing.id);
            setLinesNonce((n) => n + 1);
            setIssuing(null);
          }} />
      )}

      {scanning && (
        <SlipScanDialog w={scanning} who={who} initialFile={scanFile}
          onClose={() => { setScanning(null); setScanFile(null); }}
          onDone={() => {
            setOpen(scanning.id);
            setLinesNonce((n) => n + 1);
            setScanning(null);
            setScanFile(null);
          }} />
      )}

      {closing && (
        <CloseDialog w={closing} onClose={() => setClosing(null)}
          onDone={(note) => run(async () => {
            await buy.closeWorkOrder(closing.id, note, who);
            setClosing(null); keepVisible("done"); await load();
          })} />
      )}

      {fixing && (
        <FixPartDialog w={fixing.w} part={fixing.part} onClose={() => setFixing(null)}
          onSave={({ to, reason }) => run(async () => {
            const c = correctionOf(fixing.part.qty, to);
            const extra = { vehId: fixing.w.vehId || null, workOrder: fixing.w.wo,
              note: `Corrected on ${fixing.w.wo}: ${reason}` };
            if (c?.kind === "issue") await parts.move(fixing.part.partId, "issue", c.qty, extra, who);
            if (c?.kind === "return") await parts.returnFromOrder(fixing.part.partId, c.qty, extra, who);
            setFixing(null); setLinesNonce((n) => n + 1);
          })} />
      )}

      {editing && (
        <EditOrderDialog w={editing} vehicles={vehicles} onClose={() => setEditing(null)}
          onSave={(after) => run(async () => {
            await buy.editWorkOrder(editing, after, who);
            setEditing(null); await load();
          })} />
      )}

      {holding && (
        <HoldDialog w={holding} onClose={() => setHolding(null)}
          onSave={(reason) => run(async () => {
            await buy.setWorkOrderHold(holding, reason, who);
            setHolding(null); await load();
          })} />
      )}

      {cancelling && (
        <ReasonDialog title={`Cancel ${cancelling.wo}`} w={cancelling}
          label="Why it is not needed" required go="CANCEL THE ORDER"
          note="For a job that is not going to be done. It stays on record as cancelled — not as finished — and can be reopened."
          onClose={() => setCancelling(null)}
          onSave={(reason) => run(async () => {
            await buy.cancelWorkOrder(cancelling, reason, who);
            setCancelling(null); keepVisible("cancelled"); await load();
          })} />
      )}

      {reopening && (
        <ReasonDialog title={`Reopen ${reopening.wo}`} w={reopening}
          label="Why — optional" go="REOPEN IT"
          note={`It goes back to ${(reopening.crew || []).length ? "in progress, with the same crew on it" : "open"}. The old close-out is kept in the work log.`}
          onClose={() => setReopening(null)}
          onSave={(reason) => run(async () => {
            await buy.reopenWorkOrder(reopening, reason, who);
            setReopening(null); keepVisible((reopening.crew || []).length ? "in progress" : "open");
            await load();
          })} />
      )}
    </>
  );

  const reading = shown.find((w) => w.id === open) || null;
  if (reading) {
    return (
      <>
        <OrderPage key={`${reading.id}:${linesNonce}`} w={reading} who={who}
          roster={roster} run={run} reload={load}
          onBack={() => setOpen(null)}
          onIssue={() => setIssuing(reading)}
          onScan={() => setScanning(reading)}
          onDropFile={(file) => { setScanFile(file); setScanning(reading); }}
          onClose={() => setClosing(reading)}
          onEdit={() => setEditing(reading)}
          onHold={() => setHolding(reading)}
          onUnhold={() => run(async () => { await buy.setWorkOrderHold(reading, null, who); await load(); })}
          onCancel={() => setCancelling(reading)}
          onReopen={() => setReopening(reading)}
          onFixPart={(part) => setFixing({ w: reading, part })} />
        {dialogs}
      </>
    );
  }

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between",
                    alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <SectionLabel>Work orders · {shown.length}</SectionLabel>
        <div className="phone-full" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <select className="phone-full" style={{ ...inp, width: 160 }} value={filter}
                  onChange={(e) => setFilter(e.target.value)}>
            <option value="live">Open and in progress</option>
            <option value="open">Open only</option>
            <option value="in progress">In progress</option>
            <option value="done">Done</option>
            <option value="cancelled">Cancelled</option>
            <option value="all">Everything</option>
          </select>
          {/* The office's job, and a long button: not on a phone. */}
          <span className="phone-hide"><Btn tone="ghost" onClick={sync}>NUMBER THE OPEN DEFECTS</Btn></span>
          <Btn className="phone-full" onClick={() => setCreating(true)}>NEW WORK ORDER</Btn>
        </div>
      </div>

      {synced && (
        <div style={{ background: C.good, color: "#fff", padding: "8px 12px",
                      borderRadius: 4, marginBottom: 12, fontSize: 13 }}>
          {synced.opened} work order{synced.opened === 1 ? "" : "s"} opened
          {synced.linked ? `, ${synced.linked} defect${synced.linked === 1 ? "" : "s"} linked` : ""}.
        </div>
      )}

      {phone ? (
        <div style={{ display: "grid", gap: 10 }}>
          {shown.map((w) => <OrderCard key={w.id} w={w} onOpen={() => setOpen(w.id)} />)}
          {!shown.length && (
            <div style={{ color: C.muted, fontSize: 15, padding: "12px 2px" }}>No work orders here.</div>
          )}
        </div>
      ) : (
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead><tr>
            <th style={th}>WO</th><th style={th}>Unit</th><th style={th}>What</th>
            <th style={th}>Priority</th><th style={th}>Who is on it</th>
            <th style={th}>State</th><th style={th}></th>
          </tr></thead>
          <tbody>
            {shown.map((w) => (
              <React.Fragment key={w.id}>
              <tr>
                <td style={{ ...td, fontFamily: "monospace" }}>
                  <button onClick={() => setOpen(w.id)}
                    title="Open the whole order"
                    style={{ background: "none", border: 0, padding: 0, cursor: "pointer",
                             font: "inherit", color: C.green700, textDecoration: "underline" }}>
                    {w.wo}
                  </button>
                </td>
                <td style={td}>{w.unit}</td>
                <td style={td}>
                  {w.title}
                  {w.detail && (
                    <div style={{ color: C.muted, fontSize: 12 }}>{w.detail}</div>
                  )}
                </td>
                <td style={td}>
                  <span style={{
                    color: w.priority === "now" ? C.pull
                         : w.priority === "today" ? C.watch : C.muted,
                    fontWeight: w.priority === "normal" ? 400 : 700,
                  }}>{PRIO_LABEL[w.priority]}</span>
                </td>
                <td style={td}>
                  <Crew wo={w} roster={roster} who={who} run={run} reload={load} />
                </td>
                <td style={td}>
                  {w.state}
                  {w.holdReason && (
                    <div style={{ color: C.watch, fontSize: 12, fontWeight: 600 }}>
                      {w.holdReason}
                    </div>
                  )}
                </td>
                <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }}>
                  {/* Parts stay open on a finished order: the invoice
                      usually arrives after the job is closed. */}
                  {actionsFor(w).parts && (
                    <>
                      <Btn tone="ghost" onClick={() => setIssuing(w)}>PARTS</Btn>
                      {" "}
                      <Btn tone="ghost" onClick={() => setScanning(w)}>SCAN SLIP</Btn>
                    </>
                  )}
                  {!isClosed(w) && (
                    <>
                      {" "}
                      <Btn tone="ghost" onClick={() => setClosing(w)}>DONE</Btn>
                    </>
                  )}
                </td>
              </tr>
              </React.Fragment>
            ))}
            {!shown.length && (
              <tr><td style={{ ...td, color: C.muted }} colSpan={7}>
                No work orders. <b>Number the open defects</b> gives every
                outstanding fault a number somebody can be put on.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      )}

      <p className="phone-hide" style={{ color: C.muted, fontSize: 12, marginTop: 12, maxWidth: 680 }}>
        Nobody on the roster yet means nothing to assign to — add mechanics under
        Setup. Tap a WO number to see the parts and hours on it. Closing a work
        order here does not mark a defect repaired; that is done on the Defects
        tab, by whoever actually fixed it.
      </p>

      {creating && (
        <NewOrderDialog vehicles={vehicles} roster={roster}
          onClose={() => setCreating(false)}
          onSave={(info) => run(async () => {
            await buy.createWorkOrder(info, who);
            setCreating(false); await load();
          })} />
      )}

      {dialogs}
    </>
  );
}

/* ── A work order on a phone ──────────────────────────────────────
   The whole card is the button: the truck big, what is wrong, how soon,
   and who is on it. Parts, a slip, Done and the crew are on the order's
   own page, one tap in, where there is room for them. */
function OrderCard({ w, onOpen }) {
  const crew = (w.crew || []).map((c) => c.name).join(", ");
  const prioColor = w.priority === "now" ? C.pull : w.priority === "today" ? C.watch : C.muted;
  return (
    <button type="button" onClick={onOpen} aria-label={`Open ${w.wo} — ${w.unit || "no unit"} — ${w.title}`}
      style={{ display: "block", width: "100%", textAlign: "left", cursor: "pointer",
        background: C.card, border: `1px solid ${C.line}`, borderRadius: 14,
        borderLeft: `5px solid ${w.priority === "normal" ? C.line : prioColor}`,
        padding: "12px 14px", font: "inherit", color: C.ink }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
        <span style={{ fontFamily: FM, fontWeight: 700, fontSize: 20, color: C.green900 }}>
          {w.unit || "No unit"}
        </span>
        <span style={{ fontFamily: FM, fontSize: 12.5, color: C.muted }}>{w.wo}</span>
        <span style={{ marginLeft: "auto", fontSize: 13, fontWeight: 700, color: prioColor }}>
          {PRIO_LABEL[w.priority]}
        </span>
      </div>
      <div style={{ fontSize: 17, fontWeight: 600, marginTop: 4, lineHeight: 1.3 }}>{w.title}</div>
      <div style={{ fontSize: 13.5, color: C.muted, marginTop: 6 }}>
        {w.state}{w.holdReason ? ` · on hold: ${w.holdReason}` : ""}
        {" · "}{crew || "nobody on it yet"}
      </div>
    </button>
  );
}

/* ── A job somebody decided on ─────────────────────────────────── */

/* The unit is a dropdown over the equipment list rather than a typed
   number, so a work order lands on the same truck the tires, services
   and hours do. Anything not in Motive — a rental, a customer's truck —
   gets added under Setup → Equipment first and then appears here.

   Blank is allowed and means it. Not every job is a truck: a shelving
   build or a yard tidy is real work somebody should be able to number
   and book hours against. */

/* ── Who is on a job ───────────────────────────────────────────────
   A crew, not a person. Two hands on a transmission is ordinary shop
   work, and a single dropdown made the shop choose which of the two to
   lie about — the other one was then working a job that on every screen
   belonged to somebody else, and it stayed off their own worklist.

   Names read as a list with a × on each rather than as a multi-select.
   A multi-select on a phone is a scrolling box where the last tap
   silently drops everything else, which is exactly the mistake this is
   meant to stop being possible.

   The first one on it is the lead, and is marked, because a few things
   still want one name and somebody should know which one it will be.
   Taking the lead off promotes whoever is left rather than emptying the
   job — the database does that, so it is true no matter what wrote the
   change. */
function Crew({ wo, roster, who, run, reload }) {
  const on = wo.crew || [];
  const done = isClosed(wo);
  const left = roster.filter((m) => !on.some((c) => c.mechanicId === m.id));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 150 }}>
      {on.map((c, i) => (
        <span key={c.mechanicId} style={{
          display: "inline-flex", alignItems: "center", gap: 6,
          background: C.paper, border: `1px solid ${C.line}`, borderRadius: 3,
          padding: "2px 4px 2px 7px", fontSize: 12.5, maxWidth: 190,
        }}>
          <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis",
                         whiteSpace: "nowrap" }}>
            {c.name}
            {i === 0 && on.length > 1 && (
              <span style={{ color: C.muted, fontSize: 11 }}> · lead</span>
            )}
          </span>
          {!done && (
            <button title={`Take ${c.name} off this job`}
              onClick={() => run(async () => {
                await buy.removeFromCrew(wo.id, c.mechanicId);
                await reload();
              })}
              style={{ background: "none", border: 0, cursor: "pointer", padding: 0,
                       lineHeight: 1, color: C.muted, fontSize: 15 }}>×</button>
          )}
        </span>
      ))}

      {!done && !!left.length && (
        <select style={{ ...inp, maxWidth: 190, fontSize: 12.5, padding: "4px 6px" }}
          value=""
          onChange={(e) => run(async () => {
            const m = roster.find((x) => x.id === e.target.value);
            if (m) await buy.addToCrew(wo.id, m, who);
            await reload();
          })}>
          <option value="">{on.length ? "+ another pair of hands" : "— nobody —"}</option>
          {left.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      )}

      {done && !on.length && <span style={{ color: C.muted }}>—</span>}
    </div>
  );
}

function NewOrderDialog({ vehicles, roster, onClose, onSave }) {
  const [f, setF] = useState({
    vehId: "", title: "", detail: "", priority: "normal", crew: [],
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const veh = vehicles.find((v) => v.id === f.vehId);
  const notOn = roster.filter((m) => !f.crew.some((c) => c.id === m.id));
  const ready = f.title.trim().length > 0;

  return (
    <Modal title="New work order" onClose={onClose} width={560}>
      <div className="grid gap-3" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <Field label="Unit">
          <select style={inp} value={f.vehId} onChange={set("vehId")}>
            <option value="">No unit — shop job</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.num}{v.manual ? " (not in Motive)" : ""}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Priority">
          <select style={inp} value={f.priority} onChange={set("priority")}>
            <option value="normal">Normal</option>
            <option value="today">Today</option>
            <option value="now">Now</option>
          </select>
        </Field>
        <div style={{ gridColumn: "1 / -1" }}>
          <Field label="What needs doing">
            <input style={inp} value={f.title} autoFocus onChange={set("title")}
              placeholder="Replace the drive-side mirror" />
          </Field>
        </div>
        <div style={{ gridColumn: "1 / -1" }}>
          <Field label="Detail">
            <input style={inp} value={f.detail} onChange={set("detail")}
              placeholder="optional" />
          </Field>
        </div>
        <div style={{ gridColumn: "1 / -1" }}>
          <Field label="Put someone on it">
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {f.crew.map((m) => (
                <span key={m.id} style={{
                  display: "inline-flex", alignItems: "center", gap: 6,
                  background: C.paper, border: `1px solid ${C.line}`, borderRadius: 3,
                  padding: "3px 5px 3px 9px", fontSize: 13,
                }}>
                  {m.name}
                  <button onClick={() => setF({
                    ...f, crew: f.crew.filter((x) => x.id !== m.id),
                  })} title={`Take ${m.name} back off`}
                    style={{ background: "none", border: 0, cursor: "pointer", padding: 0,
                             lineHeight: 1, color: C.muted, fontSize: 16 }}>×</button>
                </span>
              ))}
              {!!notOn.length && (
                <select style={{ ...inp, width: 220 }} value=""
                  onChange={(e) => {
                    const m = roster.find((x) => x.id === e.target.value);
                    if (m) setF({ ...f, crew: [...f.crew, m] });
                  }}>
                  <option value="">
                    {f.crew.length ? "+ another pair of hands" : "— nobody yet —"}
                  </option>
                  {notOn.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              )}
            </div>
          </Field>
        </div>
      </div>

      <p style={{ fontSize: 12.5, color: C.muted, marginTop: 12, lineHeight: 1.5 }}>
        This gets its own number off the same run as every other work order. It is
        not tied to a defect, so no sync will ever renumber it or close it — only
        somebody here can.
      </p>

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 4 }}>
        <Btn tone="ghost" onClick={onClose}>CANCEL</Btn>
        <Btn disabled={!ready} onClick={() => onSave({
          vehId: f.vehId || null,
          unit: veh ? veh.num : null,
          title: f.title.trim(),
          detail: f.detail.trim() || null,
          priority: f.priority,
          assignTo: f.crew,
        })}>OPEN IT</Btn>
      </div>
    </Modal>
  );
}

/* ── Parts onto a work order ───────────────────────────────────── */

/* This issues stock the same way the Inventory screen does — same
   function, same ledger, same trigger moving on_hand. The only thing it
   adds is filling in the work order number and the truck for you,
   instead of somebody typing WO-1043 into a box and getting a digit
   wrong. */
function IssuePartsDialog({ w, who, onClose, onDone }) {
  const [all, setAll] = useState(null);
  const [q, setQ] = useState("");
  const [pick, setPick] = useState(null);
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    parts.listParts()
      .then((rows) => setAll(rows.filter((p) => p.active !== false)))
      .catch((e) => setErr(sayOffline(e, "load") || e.message || String(e)));
  }, []);

  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!all || !s) return [];
    return all.filter((p) =>
      `${p.num} ${p.name}`.toLowerCase().includes(s)).slice(0, 12);
  }, [all, q]);

  const n = Number(qty);
  const save = async () => {
    setBusy(true); setErr("");
    try {
      await parts.move(pick.id, "issue", n,
        { vehId: w.vehId || null, workOrder: w.wo, note: note || null }, who);
      onDone();
    } catch (e) {
      setErr(e.message || String(e));
    } finally { setBusy(false); }
  };

  return (
    <Modal title={`Issue parts to ${w.wo}`}
      sub={`${w.unit || "shop job"} · ${w.title}`} onClose={onClose} width={560}>
      {err && <div style={{ background: C.pull, color: "#fff", padding: "8px 12px",
                            borderRadius: 4, marginBottom: 12, fontSize: 13 }}>{err}</div>}

      <Field label="Find a part">
        <input style={inp} value={q} autoFocus onChange={(e) => { setQ(e.target.value); setPick(null); }}
          placeholder={all ? "part number or description" : "loading the shelf…"} />
      </Field>

      {!pick && hits.map((p) => (
        <button key={p.id} onClick={() => { setPick(p); setQ(`${p.num} — ${p.name}`); }}
          style={{ display: "block", width: "100%", textAlign: "left", cursor: "pointer",
                   background: C.card, border: `1px solid ${C.line}`, borderRadius: 6,
                   padding: "7px 10px", marginBottom: 4, font: "inherit", fontSize: 13 }}>
          <b style={{ fontFamily: "monospace" }}>{p.num}</b> {p.name}
          <span style={{ color: C.muted }}>
            {" · "}{nf(p.available)} on the shelf{p.shop ? ` · ${p.shop}` : ""}
          </span>
        </button>
      ))}

      {pick && (
        <div className="grid gap-3" style={{ gridTemplateColumns: "1fr 1fr", marginTop: 4 }}>
          <Field label={`How many (${pick.uom || "each"})`}>
            <input type="number" min="1" step="1" style={inp} value={qty}
              onChange={(e) => setQty(e.target.value)} />
          </Field>
          <Field label="On hand after">
            <div style={{ padding: "8px 0", fontWeight: 600,
              color: pick.onHand - n < 0 ? C.pull : C.ink }}>
              {nf(pick.onHand)} → {nf(pick.onHand - n)}
            </div>
          </Field>
          <div style={{ gridColumn: "1 / -1" }}>
            <Field label="Note">
              <input style={inp} value={note} onChange={(e) => setNote(e.target.value)}
                placeholder="optional" />
            </Field>
          </div>
        </div>
      )}

      {pick && n > pick.available && (
        <p style={{ fontSize: 12.5, color: C.watch, fontWeight: 600, lineHeight: 1.5 }}>
          That is more than the {nf(pick.available)} available. It will still go
          through — the shelf is the truth and the count should follow it — but
          check the bin.
        </p>
      )}

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 8 }}>
        <Btn tone="ghost" onClick={onClose}>CANCEL</Btn>
        <Btn disabled={!pick || !(n > 0) || busy} onClick={save}>ISSUE</Btn>
      </div>
    </Modal>
  );
}

/* ── What has gone onto an order ───────────────────────────────── */

/* Parts and hours found by the order's number, which is how they were
   already being recorded — a part issued against WO-1043 by somebody
   typing the number counts here exactly the same as one issued from the
   button above. */
/* ── A work order as a page ───────────────────────────────────────
   Everything about one job on one sheet: what is wrong with the truck,
   how long it has been that way, who has been on it, what they did in
   their own words, the time booked and the parts issued.

   It prints, because a shop runs on paper more than anybody building
   software expects. The packet goes on the dash, gets written on in
   pencil, and comes back. Everything the screen needs and the paper
   does not is marked no-print; the sheet keeps a ruled space at the
   bottom for what gets written there anyway.

   The arithmetic and the wording are in workOrderPage.js, so what this
   says about a job can be checked without a browser. */
function OrderPage({ w, who, roster = [], run, reload, onBack, onIssue, onScan, onDropFile, onClose, onEdit,
                    onHold, onUnhold, onCancel, onReopen, onFixPart }) {
  const can = actionsFor(w);
  const [lines, setLines] = useState(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let live = true;
    buy.workOrderLines(w.wo)
      .then((r) => { if (live) setLines(r); })
      .catch((e) => { if (live) setErr(sayOffline(e, "load") || e.message || String(e)); });
    return () => { live = false; };
  }, [w.wo]);

  const d = packet(w, lines || {}, Date.now());
  /* Netted by part, so one taken back off is not shown as a second line. */
  const net = netParts(d.parts);
  const TONE = { done: C.good, hold: C.watch, working: C.green700,
                 stale: C.pull, open: C.muted };

  const Row = ({ label, children }) => (
    <div style={{ display: "flex", gap: 10, fontSize: 13, lineHeight: 1.6 }}>
      <span style={{ color: C.muted, minWidth: 92 }}>{label}</span>
      <span style={{ color: C.ink, fontWeight: 600 }}>{children}</span>
    </div>
  );

  const Block = ({ title, children }) => (
    <div className="print-block" style={{ marginTop: 18 }}>
      <div style={{ fontFamily: FD, fontSize: 12, fontWeight: 700, letterSpacing: "0.1em",
        textTransform: "uppercase", color: C.muted, borderBottom: `1px solid ${C.line}`,
        paddingBottom: 4, marginBottom: 8 }}>{title}</div>
      {children}
    </div>
  );

  /* An invoice PDF (or a photo of a slip) dragged out of an email and
     dropped anywhere on the order opens Scan a slip with it. Only where
     parts can go on the order. */
  const [dropping, setDropping] = useState(false);
  const canDrop = can.parts && !!onDropFile;
  const dropProps = canDrop ? {
    onDragOver: (e) => {
      if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
      e.preventDefault();
      if (!dropping) setDropping(true);
    },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDropping(false); },
    onDrop: (e) => {
      const file = e.dataTransfer?.files?.[0];
      setDropping(false);
      if (!file) return;
      e.preventDefault();
      onDropFile(file);
    },
  } : {};

  return (
    <div {...dropProps} style={{ position: "relative" }}>
      {dropping && (
        <div className="no-print" style={{ position: "absolute", inset: 0, zIndex: 5, borderRadius: 8,
          border: `3px dashed ${C.green700}`, background: "rgba(238,245,240,0.92)",
          display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none",
          fontFamily: FD, fontSize: 22, fontWeight: 700, color: C.green700, textAlign: "center", padding: 20 }}>
          Drop the invoice to scan it onto {w.wo}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between no-print"
        style={{ gap: 8, marginBottom: 12 }}>
        <Btn tone="ghost" onClick={onBack}>&larr; ALL WORK ORDERS</Btn>
        <div className="flex flex-wrap phone-full phone-buttons" style={{ gap: 6 }}>
          {can.edit && <Btn tone="ghost" onClick={onEdit}>EDIT</Btn>}
          {can.parts && <Btn tone="ghost" onClick={onIssue}>PARTS</Btn>}
          {can.parts && onScan && <Btn tone="ghost" onClick={onScan}>SCAN A SLIP</Btn>}
          {can.hold && <Btn tone="ghost" onClick={onHold}>HOLD</Btn>}
          {can.unhold && <Btn tone="ghost" onClick={onUnhold}>TAKE OFF HOLD</Btn>}
          {can.cancel && <Btn tone="ghost" onClick={onCancel}>CANCEL ORDER</Btn>}
          {can.reopen && <Btn tone="ghost" onClick={onReopen}>REOPEN</Btn>}
          {can.done && <Btn tone="ghost" onClick={onClose}>DONE</Btn>}
          <Btn className="phone-hide" onClick={() => window.print()}>PRINT</Btn>
        </div>
      </div>

      <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 8,
        padding: "20px 24px 26px", maxWidth: 860 }}>

        {/* The heading the screen does not need and a sheet on a dash
            very much does, or it comes out of the printer anonymous. */}
        <div className="print-only" style={{ display: "none", fontFamily: FD, fontSize: 11,
          letterSpacing: "0.16em", textTransform: "uppercase", color: C.muted, marginBottom: 6 }}>
          The Allen Company · Haul Division · work order
        </div>

        <div className="flex flex-wrap items-baseline justify-between" style={{ gap: 12 }}>
          <div>
            <div style={{ fontFamily: FM, fontSize: 30, fontWeight: 700, color: C.green900,
              lineHeight: 1.05 }}>{w.wo}</div>
            <div style={{ fontFamily: FD, fontSize: 19, fontWeight: 700, color: C.ink,
              marginTop: 2 }}>{w.unit || "No unit on it"}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontFamily: FD, fontSize: 15, fontWeight: 700,
              color: TONE[d.status.tone] || C.muted }}>{d.status.line}</div>
            <div style={{ fontSize: 12.5, color: C.muted, marginTop: 2 }}>
              {PRIO_LABEL[w.priority] || w.priority} priority
            </div>
          </div>
        </div>

        <div style={{ marginTop: 14, display: "grid", gap: 2 }}>
          <Row label="Raised">
            {w.at ? fmtDate(w.at) : "—"}{w.createdBy ? ` · ${w.createdBy}` : ""}
          </Row>
          <Row label="On it">
            {/* Who is on it can be changed here as well as on the list —
                on screen only; the printed sheet just names them. */}
            {can.crew && run ? (
              <>
                <span className="print-only" style={{ display: "none" }}>
                  {d.crew.length ? d.crew.join(", ") : "Nobody yet"}
                </span>
                <span className="no-print">
                  {/* Said in words as well as by an empty picker — "nobody
                      on it" is the thing a supervisor opens the job to see. */}
                  {!d.crew.length && (
                    <span style={{ display: "block", marginBottom: 4 }}>Nobody yet</span>
                  )}
                  <Crew wo={w} roster={roster} who={who} run={run} reload={reload} />
                </span>
              </>
            ) : (d.crew.length ? d.crew.join(", ") : "Nobody yet")}
          </Row>
          {w.startedAt && <Row label="Started">{fmtDate(w.startedAt)}</Row>}
          {w.state === "cancelled" && w.completedAt && (
            <Row label="Cancelled">
              {fmtDate(w.completedAt)}{w.completedBy ? ` · ${w.completedBy}` : ""}
            </Row>
          )}
          {w.state === "done" && w.completedAt && (
            <Row label="Finished">
              {fmtDate(w.completedAt)}{w.completedBy ? ` · ${w.completedBy}` : ""}
            </Row>
          )}
        </div>

        <Block title="What needs doing">
          <div style={{ fontSize: 15, fontWeight: 600, color: C.ink }}>{w.title}</div>
          {w.detail && (
            <div style={{ fontSize: 13.5, color: C.ink, lineHeight: 1.6, marginTop: 5,
              whiteSpace: "pre-wrap" }}>{w.detail}</div>
          )}
          {w.holdReason && (
            <div style={{ fontSize: 13, color: C.watch, fontWeight: 600, marginTop: 8 }}>
              On hold — {w.holdReason}
            </div>
          )}
        </Block>

        <DvirOnOrder defectKey={w.key} Block={Block} />

        {/* A part, its number, the damage — on any order that is not
            cancelled, finished ones included, like parts and slips. */}
        <OrderPhotos w={w} who={who} Block={Block} canAdd={can.parts} />

        {err && (
          <div style={{ color: C.pull, fontSize: 13, marginTop: 14 }}>{err}</div>
        )}
        {!lines && !err && (
          <div style={{ color: C.muted, fontSize: 13, marginTop: 14 }}>Loading the rest…</div>
        )}

        {lines && d.untouched && (
          <Block title="Progress">
            <div style={{ fontSize: 13, color: C.muted, lineHeight: 1.6 }}>
              Nothing booked to this order yet — no hours and no parts.
              Hours land here when somebody books them against {w.wo} on their timecard.
            </div>
          </Block>
        )}

        {/* What they actually did, in their own words and oldest first.
            This is the running story of the job, and it is the reason
            somebody picks the sheet up. */}
        {lines && d.done.length > 0 && (
          <Block title="What has been done">
            {d.done.map((x, i) => (
              <div key={i} style={{ marginBottom: 9 }}>
                <div style={{ fontSize: 12, color: C.muted, fontFamily: FM }}>
                  {x.date ? fmtDate(x.date) : "undated"}
                  {x.who ? ` · ${x.who}` : ""}
                  {x.hours ? ` · ${nf(x.hours, 2)} h` : ""}
                </div>
                <div style={{ fontSize: 13.5, color: C.ink, lineHeight: 1.55,
                  whiteSpace: "pre-wrap" }}>{x.did}</div>
              </div>
            ))}
          </Block>
        )}

        {lines && d.days.length > 0 && (
          <Block title="Time on it">
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <tbody>
                {d.days.map((day, i) => (
                  <tr key={i} style={{ borderTop: i ? `1px solid ${C.lineSoft}` : "none" }}>
                    <td style={{ ...td, fontFamily: FM, whiteSpace: "nowrap" }}>
                      {day.date ? fmtDate(day.date) : "undated"}
                    </td>
                    <td style={td}>{day.who.join(", ")}</td>
                    <td style={{ ...td, ...tdNum, fontWeight: 600, whiteSpace: "nowrap" }}>
                      {nf(day.hours, 2)} h
                    </td>
                  </tr>
                ))}
                <tr style={{ borderTop: `2px solid ${C.line}` }}>
                  <td style={td} colSpan={2}>
                    <b>Total labour</b>
                  </td>
                  <td style={{ ...td, ...tdNum, fontWeight: 700, whiteSpace: "nowrap" }}>
                    {nf(d.hoursTotal, 2)} h
                  </td>
                </tr>
              </tbody>
            </table>
          </Block>
        )}

        {lines && net.length > 0 && (
          <Block title="Parts issued">
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <tbody>
                {net.map((p, i) => (
                  <tr key={p.key} style={{ borderTop: i ? `1px solid ${C.lineSoft}` : "none" }}>
                    <td style={{ ...td, fontFamily: FM, whiteSpace: "nowrap" }}>
                      {nf(p.qty)} × {p.num}
                    </td>
                    <td style={td}>
                      {p.name}
                      {p.who && (
                        <span style={{ color: C.muted }}> · {p.who}</span>
                      )}
                    </td>
                    <td style={{ ...td, ...tdNum, whiteSpace: "nowrap" }}>
                      {p.cost == null ? "—" : `$${nf(p.cost, 2)}`}
                    </td>
                    <td className="no-print" style={{ ...td, textAlign: "right", width: 1 }}>
                      {/* Putting it right against the invoice. A typed part
                          with no catalogue entry has no shelf to go back to. */}
                      {can.fixParts && p.partId && onFixPart && (
                        <button onClick={() => onFixPart(p)} className="text-link"
                          title={`Change or take off ${p.num}`}
                          style={{ ...linkBtn, fontSize: 12.5 }}>Fix</button>
                      )}
                    </td>
                  </tr>
                ))}
                <tr style={{ borderTop: `2px solid ${C.line}` }}>
                  <td style={td} colSpan={2}><b>Total parts</b></td>
                  <td style={{ ...td, ...tdNum, fontWeight: 700, whiteSpace: "nowrap" }}>
                    ${nf(d.partsCost, 2)}
                  </td>
                </tr>
              </tbody>
            </table>
            {/* A total with holes in it says so, or somebody quotes it. */}
            {d.partsWithoutCost > 0 && (
              <div style={{ fontSize: 12, color: C.muted, marginTop: 5 }}>
                {d.partsWithoutCost} part{d.partsWithoutCost === 1 ? " has" : "s have"} no
                cost on file and {d.partsWithoutCost === 1 ? "is" : "are"} not in that figure.
              </div>
            )}
          </Block>
        )}

        <SlipsOnOrder wo={w.wo} />

        {isClosed(w) && w.completionNote && (
          <Block title={w.state === "cancelled" ? "Cancelled" : "Closed out"}>
            <div style={{ fontSize: 13.5, color: C.ink, lineHeight: 1.6,
              whiteSpace: "pre-wrap" }}>{w.completionNote}</div>
          </Block>
        )}

        {/* Ruled space, on paper only. Somebody is going to write on
            this sheet whatever the app does, and a line to write on
            beats the margin. */}
        <div className="print-only" style={{ display: "none", marginTop: 22 }}>
          <div style={{ fontFamily: FD, fontSize: 12, fontWeight: 700, letterSpacing: "0.1em",
            textTransform: "uppercase", color: C.muted, borderBottom: `1px solid ${C.line}`,
            paddingBottom: 4, marginBottom: 14 }}>Notes from the floor</div>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} style={{ borderBottom: `1px solid ${C.line}`, height: 26 }} />
          ))}
          <div style={{ display: "flex", gap: 26, marginTop: 20, fontSize: 12, color: C.muted }}>
            <div style={{ flex: 1 }}>
              <div style={{ borderBottom: `1px solid ${C.line}`, height: 24 }} />
              Signed
            </div>
            <div style={{ width: 170 }}>
              <div style={{ borderBottom: `1px solid ${C.line}`, height: 24 }} />
              Date
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Editing an order ───────────────────────────────────────────────
   The title, what needs doing, priority and the unit — on any order,
   open or closed, because a closed order with the wrong truck on it is
   wrong in that truck's history for good. A closed one also lets the
   close-out note be put right. What changed is said before it saves and
   written to the work log after. */
function EditOrderDialog({ w, vehicles, onClose, onSave }) {
  const [f, setF] = useState(() => formOf(w));
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const closed = isClosed(w);
  const changes = changesOf(w, f, { closed });
  const why = whyNotSaveable(f);

  return (
    <Modal title={`Edit ${w.wo}`} sub={`${w.unit || "shop job"} · ${w.state}`}
      onClose={onClose} width={600}>
      <div className="grid gap-3" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <div style={{ gridColumn: "1 / -1" }}>
          <Field label="What the job is">
            <input style={inp} value={f.title} autoFocus onChange={set("title")} />
          </Field>
        </div>
        <div style={{ gridColumn: "1 / -1" }}>
          <Field label="What needs doing">
            <textarea style={{ ...inp, resize: "vertical", lineHeight: 1.5 }} rows={4}
              value={f.detail} onChange={set("detail")} placeholder="optional" />
          </Field>
        </div>
        <Field label="Unit">
          <select style={inp} value={f.vehId}
            onChange={(e) => {
              const v = vehicles.find((x) => x.id === e.target.value);
              setF((p) => ({ ...p, vehId: v ? v.id : "", unit: v ? v.num : "" }));
            }}>
            <option value="">No unit — shop job</option>
            {/* The unit already on it, even if it has since gone off the
                active roster, so opening the dialog does not change it. */}
            {w.vehId && !vehicles.some((v) => v.id === w.vehId) && (
              <option value={w.vehId}>{w.unit}</option>
            )}
            {vehicles.map((v) => <option key={v.id} value={v.id}>{v.num}</option>)}
          </select>
        </Field>
        <Field label="Priority">
          <select style={inp} value={f.priority} onChange={set("priority")}>
            {PRIORITIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        {closed && (
          <div style={{ gridColumn: "1 / -1" }}>
            <Field label={w.state === "cancelled" ? "Why it was cancelled" : "What was done"}>
              <textarea style={{ ...inp, resize: "vertical", lineHeight: 1.5 }} rows={3}
                value={f.completionNote} onChange={set("completionNote")} />
            </Field>
          </div>
        )}
      </div>

      <p style={{ fontSize: 12.5, marginTop: 12, lineHeight: 1.5,
        color: why ? C.pull : changes.length ? C.ink : C.muted, fontWeight: why ? 600 : 400 }}>
        {why || (changes.length ? `Changing: ${sayChanges(changes)}.` : "Nothing changed yet.")}
      </p>

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 8 }}>
        <Btn tone="ghost" onClick={onClose}>CANCEL</Btn>
        <Btn disabled={!!why || !changes.length} onClick={() => onSave(f)}>SAVE CHANGES</Btn>
      </div>
    </Modal>
  );
}

/* Holding a job from the office side — the same reasons the mechanics
   pick from when they leave one unfinished. */
function HoldDialog({ w, onClose, onSave }) {
  const [reason, setReason] = useState("");
  return (
    <Modal title={`Hold ${w.wo}`} sub={`${w.unit || "shop job"} · ${w.title}`} onClose={onClose}>
      <div className="flex flex-wrap" style={{ gap: 6, marginBottom: 10 }}>
        {buy.HOLD_REASONS.map((r) => (
          <button key={r} onClick={() => setReason(r)}
            style={{ fontFamily: FD, fontSize: 12.5, fontWeight: 600, padding: "6px 11px",
              borderRadius: 999, cursor: "pointer",
              border: `1px solid ${reason === r ? C.green700 : C.line}`,
              background: reason === r ? C.green700 : "#fff",
              color: reason === r ? "#fff" : C.ink }}>{r}</button>
        ))}
      </div>
      <Field label="Why it is on hold">
        <input style={inp} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="pick one above or type it" />
      </Field>
      <p style={{ fontSize: 12, color: C.muted }}>
        It stays open with the reason on it, so it does not read as a job nobody has touched.
      </p>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Btn tone="ghost" onClick={onClose}>CANCEL</Btn>
        <Btn disabled={!reason.trim()} onClick={() => onSave(reason.trim())}>PUT ON HOLD</Btn>
      </div>
    </Modal>
  );
}

/* Cancel and reopen: one box for why, and a sentence saying what
   happens. A cancel has to give a reason; a reopen may. */
function ReasonDialog({ title, w, label, required, note, go, onClose, onSave }) {
  const [reason, setReason] = useState("");
  const why = required ? whyNotCancelled(reason) : "";
  return (
    <Modal title={title} sub={`${w.unit || "shop job"} · ${w.title}`} onClose={onClose}>
      <Field label={label}>
        <input style={inp} value={reason} autoFocus onChange={(e) => setReason(e.target.value)} />
      </Field>
      <p style={{ fontSize: 12, color: C.muted, lineHeight: 1.5 }}>{note}</p>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Btn tone="ghost" onClick={onClose}>BACK</Btn>
        <Btn disabled={!!why} onClick={() => onSave(reason.trim())}>{go}</Btn>
      </div>
    </Modal>
  );
}

/* ── Putting a part right ───────────────────────────────────────────
   Against the invoice, usually after the job is closed: the wrong part
   number was entered, or two went on the order and one was used. Down
   puts the difference back on the shelf, up issues more, and the reason
   is written on the movement so the ledger says why the order changed. */
function FixPartDialog({ w, part, onClose, onSave }) {
  const [to, setTo] = useState(String(part.qty));
  const [reason, setReason] = useState("");
  const c = correctionOf(part.qty, to);
  const why = whyNotFixed(part.qty, to, reason);
  return (
    <Modal title={`${part.num} on ${w.wo}`} sub={`${part.name || "part"} · ${nf(part.qty)} on the order now`}
      onClose={onClose}>
      <div className="flex flex-wrap" style={{ gap: 10, alignItems: "end" }}>
        <Field label="How many should be on the order">
          <input type="number" min="0" step="1" style={{ ...inp, width: 140, fontFamily: FM }}
            value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Btn tone="ghost" onClick={() => setTo("0")}>TAKE IT OFF</Btn>
      </div>
      <div style={{ marginTop: 10 }}>
        <Field label="Why">
          <input style={inp} value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. invoice shows DBF6776, not DBL7900" />
        </Field>
      </div>
      <p style={{ fontSize: 12.5, color: C.muted, lineHeight: 1.5 }}>
        {!c ? "Nothing changes yet."
          : c.kind === "return"
            ? `${nf(c.qty)} go${c.qty === 1 ? "es" : ""} back on the shelf and come${c.qty === 1 ? "s" : ""} off ${w.wo}.`
            : `${nf(c.qty)} more ${c.qty === 1 ? "is" : "are"} issued off the shelf to ${w.wo}.`}
        {" "}To put a different part on, add it with PARTS.
      </p>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Btn tone="ghost" onClick={onClose}>BACK</Btn>
        <Btn disabled={!!why} onClick={() => onSave({ to, reason: reason.trim() })}>SAVE</Btn>
      </div>
      {why && (to !== String(part.qty) || reason) && (
        <p style={{ fontSize: 12, color: C.watch, fontWeight: 600, marginTop: 6 }}>{why}</p>
      )}
    </Modal>
  );
}

function CloseDialog({ w, onClose, onDone }) {
  const [note, setNote] = useState("");
  return (
    <Modal title={`Close ${w.wo}`} onClose={onClose}>
      <p style={{ fontSize: 13, color: C.muted, marginTop: 0 }}>
        {w.unit} · {w.title}
      </p>
      <Field label="What was done">
        <input style={inp} value={note} autoFocus
               onChange={(e) => setNote(e.target.value)} />
      </Field>
      <p style={{ fontSize: 12, color: C.muted }}>
        This closes the work order. It does not mark the defect repaired —
        that belongs to whoever fixed it, on the Defects tab.
      </p>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Btn tone="ghost" onClick={onClose}>CANCEL</Btn>
        <Btn onClick={() => onDone(note)}>CLOSE IT</Btn>
      </div>
    </Modal>
  );
}

/* ── Work history ──────────────────────────────────────────────── */

const iso = (d) => d.toISOString().slice(0, 10);

function History() {
  const [rows, setRows] = useState([]);
  const [kind, setKind] = useState("all");
  const [unit, setUnit] = useState("all");
  const [whoF, setWhoF] = useState("all");
  const [from, setFrom] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() - 30); return iso(d);
  });
  const [to, setTo] = useState(() => iso(new Date()));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    buy.workHistory({ from, to })
      .then((r) => { if (live) { setRows(r); setLoading(false); } })
      .catch(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [from, to]);

  const units = useMemo(
    () => [...new Set(rows.map((r) => r.unit).filter(Boolean))].sort(), [rows]);
  const people = useMemo(
    () => [...new Set(rows.map((r) => r.who).filter(Boolean))].sort(), [rows]);

  const shown = useMemo(() => rows.filter((r) =>
    (kind === "all" || r.kind === kind) &&
    (unit === "all" || r.unit === unit) &&
    (whoF === "all" || r.who === whoF)), [rows, kind, unit, whoF]);

  /* The audit export is the whole record, timestamps and all, because
     the point of an audit is that somebody else can check it. */
  const exportCsv = () => {
    const csv = toCSV([
      ["Timestamp", "Date", "Type", "What", "Unit", "Summary", "Who", "Work order", "Hours"],
      ...shown.map((r) => [
        r.at, r.at.slice(0, 10), r.kind, r.what, r.unit, r.summary,
        r.who, r.workOrder, r.hours ?? "",
      ]),
    ]);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `work-history_${from}_to_${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const sel = { ...inp, width: "auto", minWidth: 120 };

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between",
                    alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <SectionLabel>Work history · {shown.length}</SectionLabel>
        <Btn tone="ghost" disabled={!shown.length} onClick={exportCsv}>AUDIT EXPORT</Btn>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
        <input type="date" style={sel} value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" style={sel} value={to} onChange={(e) => setTo(e.target.value)} />
        <select style={sel} value={kind} onChange={(e) => setKind(e.target.value)}>
          {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select style={sel} value={whoF} onChange={(e) => setWhoF(e.target.value)}>
          <option value="all">Everyone</option>
          {people.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <select style={sel} value={unit} onChange={(e) => setUnit(e.target.value)}>
          <option value="all">All units</option>
          {units.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
      </div>

      {loading ? (
        <div style={{ color: C.muted, padding: 20 }}>Reading the history…</div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead><tr>
              <th style={th}>When</th><th style={th}>What</th><th style={th}>Unit</th>
              <th style={th}>Detail</th><th style={th}>Who</th><th style={th}>Hours</th>
            </tr></thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={`${r.id}-${i}`}>
                  <td style={{ ...td, whiteSpace: "nowrap" }}>
                    {fmtDate(r.at.slice(0, 10))}
                    <span style={{ color: C.muted }}>
                      {" "}{r.at.slice(11, 16)}
                    </span>
                  </td>
                  <td style={td}>{r.what}</td>
                  <td style={td}>{r.unit}</td>
                  <td style={td}>{r.summary}</td>
                  <td style={{ ...td, color: C.muted }}>{r.who}</td>
                  <td style={tdNum}>{r.hours ?? ""}</td>
                </tr>
              ))}
              {!shown.length && (
                <tr><td style={{ ...td, color: C.muted }} colSpan={6}>
                  Nothing in that range.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
