import React, { useState, useEffect, useMemo, useRef } from "react";
import { C, FD, FM } from "./theme.js";
import { nf, fmtDate, Btn, Field, Modal, inp, linkBtn } from "./ui.jsx";
import * as parts from "./partsData.js";
import * as buy from "./purchasingData.js";
import * as slips from "./slipData.js";
import { planSlip, whyNot, toApply, costDiffers } from "./slipMatch.js";
import { typeQty, settleQty } from "./partQty.js";
import { sayOffline } from "./dbError.js";

/* ── Scanning a slip onto a work order ────────────────────────────
   Photograph the invoice or packing slip, have it read, check every
   line, then add it. Three steps on one dialog, because the mechanic is
   standing at the truck with a phone and should not be sent anywhere.

   Nothing is issued from the photo itself. The reading can be wrong —
   a crumpled slip, a handwritten quantity — so each line is shown
   against the catalog with anything doubtful said in words, and it is
   the person's tap that books it. */

const BADGE = {
  matched: { text: "IN CATALOG", color: C.good },
  likely: { text: "CHECK THE NUMBER", color: C.watch },
  new: { text: "NEW PART", color: C.muted },
};

const money = (v) => (v == null || v === "" ? "—" : `$${nf(Number(v), 2)}`);

export default function SlipScanDialog({ w, who, onClose, onDone, initialFile = null }) {
  const [step, setStep] = useState("photo");
  const [photo, setPhoto] = useState(null);
  const [slip, setSlip] = useState(null);
  const [plan, setPlan] = useState(null);
  const [catalog, setCatalog] = useState(null);
  const [vendors, setVendors] = useState([]);
  const [vendorId, setVendorId] = useState("");
  const [source, setSource] = useState("slip");
  const [shop, setShop] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  /* A file being dragged over the window. */
  const [dragging, setDragging] = useState(false);
  const camera = useRef(null);
  const library = useRef(null);
  /* One id for this slip, however many times ADD is pressed: if the
     reply is lost on shop Wi-Fi and they press it again, the database
     sees the same slip and books nothing twice. */
  const slipId = useRef(null);
  if (!slipId.current) slipId.current = slips.newSlipId();
  /* The photo already stored, so a retry does not store it again. */
  const stored = useRef({ blob: null, path: "" });

  /* The catalog and vendors load while they are taking the picture. */
  useEffect(() => {
    Promise.all([parts.listParts(), buy.listVendors()])
      .then(([p, v]) => { setCatalog(p.filter((x) => x.active !== false)); setVendors(v); })
      .catch((e) => setErr(sayOffline(e, "load") || e.message || String(e)));
  }, []);

  useEffect(() => () => { if (photo?.url) URL.revokeObjectURL(photo.url); }, [photo]);

  const shops = useMemo(() => slips.shopsOf(catalog || []), [catalog]);

  /* A photo or a PDF, from the camera, the file picker, or dropped. */
  const take = async (file) => {
    if (!file) return;
    if (!/^image\//.test(file.type || "") && !slips.isPdf(file)) {
      setErr("That is not a photo or a PDF. Drop the invoice PDF, or a picture of the slip.");
      return;
    }
    setErr(""); setBusy(true);
    try {
      const p = await slips.prepareFile(file);
      setPhoto(p);
      await read(p);
    } catch (x) {
      setErr(x.message || String(x));
    } finally { setBusy(false); }
  };
  const pick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    take(file);
  };
  const drop = (e) => {
    e.preventDefault();
    setDragging(false);
    if (busy) return;
    take(e.dataTransfer?.files?.[0]);
  };
  const dragProps = {
    onDragOver: (e) => { e.preventDefault(); if (!dragging) setDragging(true); },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); },
    onDrop: drop,
  };

  /* A file dropped on the order's page opens this with it, once the
     catalog is in so the lines are matched against it. */
  const started = useRef(false);
  useEffect(() => {
    if (!initialFile || started.current || catalog === null) return;
    started.current = true;
    take(initialFile);
  }, [initialFile, catalog]);   // eslint-disable-line

  const read = async (p = photo) => {
    setErr(""); setStep("reading");
    try {
      const s = await slips.readPhoto(w.wo, p);
      setSlip(s);
      if (!s.readable) { setStep("photo"); setErr(s.problem || "That photo could not be read. Try again, flat and well lit."); return; }
      /* The shop new parts go in: wherever most of this slip's known
         parts already live, so a run for the field truck stays with it. */
      const first = planSlip(s, { parts: catalog || [], vendors });
      const count = {};
      first.lines.forEach((l) => { if (l.part?.shop) count[l.part.shop] = (count[l.part.shop] || 0) + 1; });
      const home = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] || shops[0] || "";
      const planned = planSlip(s, { parts: catalog || [], vendors, shop: home });
      setShop(home);
      setPlan(planned);
      setVendorId(planned.vendor?.id || "");
      setStep("review");
    } catch (x) {
      setStep("photo");
      setErr(x.message || String(x));
    }
  };

  const setLine = (key, patch) => setPlan((p) => ({
    ...p, lines: p.lines.map((l) => {
      if (l.key !== key) return l;
      const next = { ...l, ...patch };
      if ("part" in patch) {
        next.match = patch.part ? "matched" : "new";
        next.catalogCost = patch.part?.cost ?? null;
        next.priceChange = !!patch.part && costDiffers(next.unitCost, patch.part.cost);
        next.updateCost = false;
      }
      if ("unitCost" in patch && next.part) next.priceChange = costDiffers(patch.unitCost, next.part.cost);
      return next;
    }),
  }));

  const ticked = plan ? plan.lines.filter((l) => l.include) : [];
  const problems = ticked.map((l) => whyNot(l, shop)).filter(Boolean);
  const vendor = vendors.find((v) => v.id === vendorId) || null;

  const save = async () => {
    setErr(""); setBusy(true);
    try {
      if (stored.current.blob !== photo.blob) {
        /* The PDF itself when it came as one: the list opens the real invoice. */
        stored.current = { blob: photo.blob, path: await slips.storeSlipFile(w.wo, photo) };
      }
      const payload = toApply(plan, {
        id: slipId.current, wo: w.wo, vehId: w.vehId, vendor, slip, shop, source,
        photoPath: stored.current.path, who,
      });
      await slips.applySlip(payload);
      onDone();
    } catch (x) {
      setErr(sayOffline(x) || x.message || String(x));
    } finally { setBusy(false); }
  };

  const errBox = err && (
    <div style={{ background: C.pull, color: "#fff", padding: "8px 12px",
      borderRadius: 4, marginBottom: 12, fontSize: 13, lineHeight: 1.5 }}>{err}</div>
  );

  /* Two inputs: one opens the camera straight away, the other the
     photo library for a slip somebody already took a picture of. */
  const inputs = (
    <>
      <input ref={camera} type="file" accept="image/*" capture="environment"
        onChange={pick} style={{ display: "none" }} />
      <input ref={library} type="file" accept="image/*,application/pdf,.pdf"
        aria-label="Choose a file" onChange={pick} style={{ display: "none" }} />
    </>
  );

  if (step !== "review") {
    return (
      <Modal title={`Scan a slip onto ${w.wo}`}
        sub={`${w.unit || "shop job"} · ${w.title}`} onClose={onClose} width={560}>
        {inputs}
        {errBox}
        {step === "reading" ? (
          <div style={{ textAlign: "center", padding: "10px 0 6px" }}>
            {photo && <img src={photo.url} alt="The slip"
              style={{ maxWidth: "100%", maxHeight: 260, borderRadius: 6, border: `1px solid ${C.line}` }} />}
            <div style={{ fontFamily: FD, fontSize: 17, fontWeight: 700, color: C.green700, marginTop: 12 }}>
              Reading the slip…
            </div>
            <div style={{ fontSize: 13, color: C.muted, marginTop: 4 }}>
              Usually 10 to 30 seconds. Nothing is added until you check it.
            </div>
          </div>
        ) : (
          <>
            <p style={{ fontSize: 13.5, color: C.ink, lineHeight: 1.6, marginTop: 0 }}>
              Lay the invoice or packing slip flat, in good light, and get the whole
              page in the picture — or use the PDF a vendor emailed. You will check every
              line before anything goes on the order.
            </p>
            <div style={{ display: "grid", gap: 10 }} {...dragProps}>
              <button onClick={() => camera.current?.click()} disabled={busy}
                style={{ padding: "18px 12px", borderRadius: 8, border: "none", cursor: "pointer",
                  background: C.green700, color: "#fff", fontFamily: FD, fontSize: 19,
                  fontWeight: 700, letterSpacing: "0.05em", opacity: busy ? 0.5 : 1 }}>
                {busy ? "PREPARING THE PHOTO…" : "TAKE A PHOTO"}
              </button>
              <Btn tone="ghost" disabled={busy} onClick={() => library.current?.click()}>
                CHOOSE A FILE — PHOTO OR PDF
              </Btn>
              {/* On a computer: drag the invoice PDF out of the email and drop it here. */}
              <div data-testid="slip-drop" style={{ border: `2px dashed ${dragging ? C.green700 : C.line}`,
                background: dragging ? "#eef5f0" : "transparent", borderRadius: 8, padding: "16px 12px",
                textAlign: "center", fontSize: 13, color: dragging ? C.green700 : C.muted }}>
                {dragging ? "Drop it to read it" : "Or drag a PDF invoice or a photo here"}
              </div>
              {photo && (
                <Btn tone="ghost" disabled={busy} onClick={() => read()}>READ THE SAME PHOTO AGAIN</Btn>
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
              <Btn tone="ghost" onClick={onClose}>CANCEL</Btn>
            </div>
          </>
        )}
      </Modal>
    );
  }

  const anyNew = ticked.some((l) => !l.part);
  const slipTotal = ticked.reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.unitCost) || 0), 0);

  return (
    <Modal title={`Check the slip — ${w.wo}`}
      sub={`${w.unit || "shop job"} · ${w.title}`} onClose={onClose} width={760}>
      {inputs}
      {errBox}

      <div className="grid gap-3" style={{ gridTemplateColumns: "minmax(0,1fr) 130px", alignItems: "start" }}>
        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
          <Field label="Vendor">
            <select style={inp} value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
              <option value="">{slip.vendorName ? `Not in our list — "${slip.vendorName}"` : "Not on the slip"}</option>
              {vendors.filter((v) => v.active || v.id === vendorId).map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          </Field>
          <Field label={slip.docType === "packing_slip" ? "Slip number" : "Invoice number"}>
            <input style={inp} value={slip.docNumber || ""}
              onChange={(e) => setSlip({ ...slip, docNumber: e.target.value })} />
          </Field>
          <Field label="Date on it">
            <input style={inp} type="date" value={slip.docDate || ""}
              onChange={(e) => setSlip({ ...slip, docDate: e.target.value || null })} />
          </Field>
        </div>
        <a href={photo.url} target="_blank" rel="noreferrer" title="Open the photo">
          <img src={photo.url} alt="The slip" style={{ width: "100%", borderRadius: 6,
            border: `1px solid ${C.line}`, display: "block" }} />
        </a>
      </div>

      {slip.reference && (
        <div style={{ fontSize: 12.5, color: C.muted, marginTop: 6 }}>
          Written on the slip: <b style={{ color: C.ink }}>{slip.reference}</b>
          {slip.reference.replace(/\s/g, "").toUpperCase() !== String(w.wo).replace(/\s/g, "").toUpperCase()
            && String(slip.reference).match(/WO/i) ? " — check this is the right work order" : ""}
        </div>
      )}

      <Field label="Where the parts came from">
        <div style={{ display: "grid", gap: 6, marginTop: 2 }}>
          {[
            ["slip", "They came in on this slip and went straight on the truck",
              "Booked as received and used — the shelf count does not change."],
            ["shelf", "They came off our shelf",
              "Taken off the shelf count, the same as PARTS."],
          ].map(([v, label, note]) => (
            <label key={v} style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer",
              border: `1px solid ${source === v ? C.green600 : C.line}`, borderRadius: 6, padding: "8px 10px",
              background: source === v ? "#F2F8F4" : "#fff" }}>
              <input type="radio" name="slip-source" checked={source === v}
                onChange={() => setSource(v)} style={{ marginTop: 3, width: 18, height: 18 }} />
              <span>
                <span style={{ fontSize: 14, fontWeight: 600, color: C.ink }}>{label}</span>
                <span style={{ display: "block", fontSize: 12, color: C.muted }}>{note}</span>
              </span>
            </label>
          ))}
        </div>
      </Field>

      {plan.doubts.map((d, i) => (
        <div key={i} style={{ fontSize: 13, color: C.watch, fontWeight: 600, marginTop: 10 }}>⚠ {d}</div>
      ))}

      <div style={{ fontFamily: FD, fontSize: 12, fontWeight: 700, letterSpacing: "0.1em",
        textTransform: "uppercase", color: C.muted, borderBottom: `1px solid ${C.line}`,
        paddingBottom: 4, margin: "16px 0 8px" }}>
        {plan.lines.length} line{plan.lines.length === 1 ? "" : "s"} read · {ticked.length} ticked to add
      </div>

      {plan.lines.map((l) => (
        <SlipLine key={l.key} l={l} catalog={catalog || []} shop={shop}
          onChange={(patch) => setLine(l.key, patch)} />
      ))}

      {anyNew && (
        <Field label="Shop the new parts go in">
          <select style={inp} value={shop} onChange={(e) => setShop(e.target.value)}>
            <option value="">Pick one</option>
            {shops.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
      )}

      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8,
        fontSize: 13, color: C.muted, marginTop: 12 }}>
        <span>Ticked lines at the slip's prices: <b style={{ color: C.ink, fontFamily: FM }}>${nf(slipTotal, 2)}</b></span>
        {slip.total != null && <span>Slip total: <b style={{ color: C.ink, fontFamily: FM }}>{money(slip.total)}</b>
          {slip.tax ? ` (tax ${money(slip.tax)})` : ""}</span>}
      </div>

      {problems.length > 0 && (
        <div style={{ fontSize: 13, color: C.pull, fontWeight: 600, marginTop: 8 }}>{problems[0]}</div>
      )}

      <div style={{ display: "flex", gap: 8, justifyContent: "space-between", flexWrap: "wrap", marginTop: 14 }}>
        <Btn tone="ghost" disabled={busy} onClick={() => { setStep("photo"); setPlan(null); }}>
          RETAKE THE PHOTO
        </Btn>
        <div style={{ display: "flex", gap: 8 }}>
          <Btn tone="ghost" onClick={onClose}>CANCEL</Btn>
          <Btn disabled={busy || !ticked.length || problems.length > 0} onClick={save}>
            {busy ? "ADDING…" : `ADD ${ticked.length} TO ${w.wo}`}
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

/* One line of the slip. Big tick box, the number and what it is, then
   quantity and price — and underneath, in words, anything about it
   that needs a second look. */
function SlipLine({ l, catalog, shop, onChange }) {
  const [finding, setFinding] = useState(false);
  const [q, setQ] = useState("");
  const badge = BADGE[l.match];
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return catalog.filter((p) => `${p.num} ${p.name}`.toLowerCase().includes(s)).slice(0, 8);
  }, [catalog, q]);

  return (
    <div style={{ border: `1px solid ${l.include ? C.green600 : C.line}`, borderRadius: 8,
      padding: "10px 12px", marginBottom: 8, background: l.include ? "#fff" : "#FAFBFC" }}>
      <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
        <input type="checkbox" checked={l.include} aria-label="Add this line"
          onChange={(e) => onChange({ include: e.target.checked })}
          style={{ width: 24, height: 24, marginTop: 2, flex: "none" }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
            <b style={{ fontFamily: FM, fontSize: 14.5 }}>{l.partNumber || "no number"}</b>
            <span style={{ fontSize: 13.5, color: C.ink }}>{l.description}</span>
            <span style={{ fontFamily: FD, fontSize: 11, fontWeight: 700, letterSpacing: "0.08em",
              color: badge.color, border: `1px solid ${badge.color}`, borderRadius: 3, padding: "0 5px" }}>
              {l.isCore ? "CORE CHARGE" : badge.text}
            </span>
          </div>
          {l.part && (
            <div style={{ fontSize: 12.5, color: C.muted, marginTop: 2 }}>
              Catalog: <b style={{ fontFamily: FM, color: C.ink }}>{l.part.num}</b> {l.part.name}
              {" · "}{l.part.shop} · {nf(l.part.onHand)} on hand · our cost {money(l.part.cost)}
            </div>
          )}
          {!l.part && l.include && (
            <div style={{ fontSize: 12.5, color: C.muted, marginTop: 2 }}>
              Not in the catalog — it will be added{shop ? ` to ${shop}` : ""} at the slip's price.
            </div>
          )}

          <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", marginTop: 8 }}>
            {!l.part && (
              <Field label="Part number">
                <input style={inp} value={l.partNumber}
                  onChange={(e) => onChange({ partNumber: e.target.value })} />
              </Field>
            )}
            <Field label="How many">
              <input style={inp} inputMode="decimal" value={l.qty ?? ""}
                onChange={(e) => onChange({ qty: typeQty(e.target.value) })}
                onBlur={(e) => onChange({ qty: e.target.value === "" ? null : settleQty(e.target.value) })} />
            </Field>
            <Field label="Each, on the slip">
              <input style={inp} inputMode="decimal" value={l.unitCost ?? ""} placeholder="no price"
                onChange={(e) => {
                  const v = e.target.value.replace(/[^0-9.]/g, "");
                  onChange({ unitCost: v === "" ? null : v });
                }} />
            </Field>
          </div>

          {l.part && l.priceChange && l.unitCost != null && (
            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13,
              color: C.watch, fontWeight: 600, marginTop: 6, cursor: "pointer" }}>
              <input type="checkbox" checked={!!l.updateCost} style={{ width: 18, height: 18 }}
                onChange={(e) => onChange({ updateCost: e.target.checked })} />
              Slip says {money(l.unitCost)}, catalog says {money(l.catalogCost)} — update the catalog cost
            </label>
          )}

          {l.doubts.map((d, i) => (
            <div key={i} style={{ fontSize: 12.5, color: C.watch, fontWeight: 600, marginTop: 4 }}>⚠ {d}</div>
          ))}

          <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 6, fontSize: 13 }}>
            {l.match === "likely" && (
              <>
                <button style={linkBtn} onClick={() => onChange({ part: l.part, include: true })}>
                  It is {l.part.num}
                </button>
                <button style={linkBtn} onClick={() => onChange({ part: null })}>It is a different part</button>
              </>
            )}
            <button style={linkBtn} onClick={() => setFinding((f) => !f)}>
              {finding ? "Close" : l.part ? "Pick a different catalog part" : "Find it in the catalog"}
            </button>
            {l.part && l.match === "matched" && (
              <button style={linkBtn} onClick={() => onChange({ part: null })}>Not this part</button>
            )}
          </div>

          {finding && (
            <div style={{ marginTop: 6 }}>
              <input style={inp} value={q} autoFocus placeholder="part number or description"
                onChange={(e) => setQ(e.target.value)} />
              {hits.map((p) => (
                <button key={p.id} onClick={() => { onChange({ part: p, include: true }); setFinding(false); setQ(""); }}
                  style={{ display: "block", width: "100%", textAlign: "left", cursor: "pointer",
                    background: C.card, border: `1px solid ${C.line}`, borderRadius: 6,
                    padding: "8px 10px", marginTop: 4, font: "inherit", fontSize: 13 }}>
                  <b style={{ fontFamily: FM }}>{p.num}</b> {p.name}
                  <span style={{ color: C.muted }}> · {p.shop} · {nf(p.onHand)} on hand</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* The slips already on an order, for its page: who scanned what, and
   the photo to check against when the invoice comes through. */
export function SlipsOnOrder({ wo, nonce }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    slips.listSlips(wo)
      .then((r) => { if (live) setRows(r); })
      /* Before the slips table exists the page must still work. */
      .catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [wo, nonce]);

  if (!rows || !rows.length) return null;
  const open = async (path) => {
    setErr("");
    try { window.open(await slips.photoLink(path), "_blank", "noopener"); }
    catch (e) { setErr(e.message || String(e)); }
  };
  return (
    <div className="print-block" style={{ marginTop: 18 }}>
      <div style={{ fontFamily: FD, fontSize: 12, fontWeight: 700, letterSpacing: "0.1em",
        textTransform: "uppercase", color: C.muted, borderBottom: `1px solid ${C.line}`,
        paddingBottom: 4, marginBottom: 8 }}>Slips scanned</div>
      {err && <div style={{ color: C.pull, fontSize: 13 }}>{err}</div>}
      {rows.map((s) => (
        <div key={s.id} style={{ display: "flex", flexWrap: "wrap", gap: 10, fontSize: 13,
          lineHeight: 1.7, alignItems: "baseline" }}>
          <span style={{ fontFamily: FM, color: C.muted }}>{fmtDate(s.at)}</span>
          <span style={{ fontWeight: 600 }}>{s.vendor || "Vendor not read"}</span>
          {s.docNumber && <span style={{ fontFamily: FM }}>#{s.docNumber}</span>}
          <span style={{ color: C.muted }}>{s.lines} line{s.lines === 1 ? "" : "s"}
            {s.total != null ? ` · slip total ${money(s.total)}` : ""}{s.who ? ` · ${s.who}` : ""}</span>
          {s.photoPath && (
            <button className="no-print" style={{ ...linkBtn, fontSize: 13 }}
              onClick={() => open(s.photoPath)}>{/\.pdf$/i.test(s.photoPath) ? "PDF" : "Photo"}</button>
          )}
        </div>
      ))}
    </div>
  );
}
