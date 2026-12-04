/* ── Changing a work order after it is raised ─────────────────────
   A work order could be raised, staffed, have parts issued to it and be
   closed. Nothing else. A title typed in a hurry stayed wrong; a job
   raised on the wrong truck stayed on it; one closed by mistake could
   not be opened again; one nobody needed any more could only be
   "finished", which put a job that never happened in the truck's
   history as done.

   This is what each state allows, what an edit changed (said in words,
   for the work log), and what a reopened order goes back to. Nothing
   here touches the database or React. */

export const PRIORITIES = [["now", "Now"], ["today", "Today"], ["normal", "Normal"]];
const PRIO = Object.fromEntries(PRIORITIES);

export const isClosed = (w) => w?.state === "done" || w?.state === "cancelled";

/* ── Parts after the fact ────────────────────────────────────────
   The parts invoice usually turns up after the job is closed, and the
   parts manager goes back to make sure what is on the order is what was
   actually used. So parts stay open on a finished order — only a
   cancelled one, where nothing was done, takes no more.

   An order's parts are a ledger: issues, and returns when something was
   taken back off. The page shows them NETTED by part — two issued and
   one returned is one on the order — and a part netted to nothing is
   not on it at all. */
export function netParts(lines = []) {
  const by = new Map();
  for (const l of lines) {
    const key = l.partId || `line:${l.id}`;
    const g = by.get(key) || { ...l, key, qty: 0, cost: 0, lines: [], who: [] };
    g.qty += Number(l.qty) || 0;
    g.cost = g.cost == null || l.cost == null ? null : g.cost + Number(l.cost);
    g.lines.push(l);
    if (l.who && !g.who.includes(l.who)) g.who.push(l.who);
    by.set(key, g);
  }
  return [...by.values()]
    .map((g) => ({ ...g, qty: Math.round(g.qty * 1000) / 1000, who: g.who.join(", ") }))
    .filter((g) => g.qty !== 0);
}

/* Putting a part on an order right: to `to` of it. A positive move
   issues more off the shelf; a negative one returns the difference. */
export function correctionOf(current, to) {
  const t = Number(to);
  if (to === "" || to == null || !Number.isFinite(t) || t < 0) return null;
  const d = Math.round((t - Number(current)) * 1000) / 1000;
  if (!d) return null;
  return d > 0 ? { kind: "issue", qty: d } : { kind: "return", qty: -d };
}

export const whyNotFixed = (current, to, reason) => {
  if (!correctionOf(current, to)) return "Put in how many should be on the order";
  if (String(reason || "").trim().length < 4) return "Say why — the invoice, the wrong number";
  return "";
};

/* The buttons an order's own page offers. Edit is always there: a done
   order with the wrong truck on it is still wrong in the truck's
   history. */
export function actionsFor(w = {}) {
  const closed = isClosed(w);
  const held = !!w.holdReason;
  return {
    edit: true,
    /* Parts are entered from invoices that arrive after the job is
       closed. Only a cancelled order — nothing done — takes no more. */
    parts: w.state !== "cancelled",
    fixParts: w.state !== "cancelled",
    crew: !closed,
    hold: !closed && !held,
    unhold: !closed && held,
    done: !closed,
    cancel: !closed,
    reopen: closed,
  };
}

const clean = (s) => String(s ?? "").trim().replace(/[ \t]+/g, " ");

/* The fields the edit dialog owns, from an order as the board loads it. */
export function formOf(w = {}) {
  return {
    title: w.title || "",
    detail: w.detail || "",
    priority: w.priority || "normal",
    vehId: w.vehId || "",
    unit: w.unit || "",
    completionNote: w.completionNote || "",
  };
}

/* Why the edit cannot be saved, or "". The title is NOT NULL and is
   what every list shows, so it cannot go blank. */
export function whyNotSaveable(f = {}) {
  if (!clean(f.title)) return "Say what the job is — the title cannot be blank";
  if (!PRIO[f.priority]) return "Pick a priority";
  return "";
}

/* What changed, field by field — empty when nothing did. */
export function changesOf(before = {}, after = {}, { closed = false } = {}) {
  const out = [];
  const b = formOf(before);
  const a = { ...b, ...after };
  const add = (field, label, from, to) => {
    if (clean(from) !== clean(to)) out.push({ field, label, from: clean(from), to: clean(to) });
  };
  add("title", "Title", b.title, a.title);
  add("detail", "What needs doing", b.detail, a.detail);
  if (b.priority !== a.priority)
    out.push({ field: "priority", label: "Priority", from: PRIO[b.priority] || b.priority,
      to: PRIO[a.priority] || a.priority });
  if ((b.vehId || "") !== (a.vehId || ""))
    out.push({ field: "unit", label: "Unit", from: b.unit || "no unit", to: a.unit || "no unit" });
  if (closed) add("completionNote", "What was done", b.completionNote, a.completionNote);
  return out;
}

const short = (s) => (s.length > 40 ? `${s.slice(0, 37)}…` : s) || "blank";

/* "Unit DT-873 → DT-874; Priority Normal → Now" — for the log and the
   confirmation line. */
export const sayChanges = (changes = []) =>
  changes.map((c) => `${c.label} ${short(c.from)} → ${short(c.to)}`).join("; ");

/* The columns an edit writes. Only what changed, so an edit made from a
   stale page cannot quietly put back somebody else's change to a field
   this person never touched. */
export function patchOf(changes = [], after = {}) {
  const p = {};
  for (const c of changes) {
    if (c.field === "title") p.title = clean(after.title);
    if (c.field === "detail") p.detail = clean(after.detail) || null;
    if (c.field === "priority") p.priority = after.priority;
    if (c.field === "unit") { p.vehicle_id = after.vehId || null; p.unit_number = after.unit || null; }
    if (c.field === "completionNote") p.completion_note = clean(after.completionNote) || null;
  }
  return p;
}

/* Back to what the crew says: somebody on it is in progress, nobody is
   open. The database will not take "in progress" with nobody assigned. */
export const reopenState = (w = {}) =>
  (w.assignedTo || (w.crew || []).length ? "in progress" : "open");

/* A cancel has to say why: otherwise a cancelled job and one that was
   finished are told apart by nothing but a word. */
export const whyNotCancelled = (reason) =>
  clean(reason).length < 4 ? "Say why it is not needed" : "";
