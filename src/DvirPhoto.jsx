import React, { useState, useEffect } from "react";
import { C, FM } from "./theme.js";
import { Modal, fmtDate, nf } from "./ui.jsx";
import * as shop from "./shopData.js";

/* ── The driver's photo of the bad part ───────────────────────────
   Copied out of Motive by the hourly job (netlify/functions/dvir-photos)
   because Motive's own link dies in fifteen minutes. A thumbnail big
   enough to tell a flat tire from a cracked lens across the shop, and a
   tap opens it full size — the point is to see the part before walking
   out to the truck. */

export function DvirThumb({ url, label, size = 64 }) {
  const [open, setOpen] = useState(false);
  if (!url) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`Photo: ${label}`}
        style={{ padding: 0, border: `1px solid ${C.line}`, borderRadius: 6, background: C.paper,
          width: size, height: size, minWidth: size, overflow: "hidden", cursor: "zoom-in" }}>
        <img src={url} alt={label} loading="lazy"
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
      </button>
      {open && (
        <Modal title="Driver's photo" sub={label} width={900} onClose={() => setOpen(false)}>
          <img src={url} alt={label}
            style={{ width: "100%", maxHeight: "75vh", objectFit: "contain", display: "block",
              background: "#111", borderRadius: 4 }} />
          <div style={{ marginTop: 10, textAlign: "right" }}>
            <a href={url} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: C.green700 }}>
              Open full size
            </a>
          </div>
        </Modal>
      )}
    </>
  );
}

const TRIP = { pre_trip: "pre-trip", post_trip: "post-trip" };
export const sayTrip = (t) => TRIP[t] || (t ? String(t).replace(/_/g, "-") : "");

/* What the DVIR said, in one line: when, which inspection, the miles,
   who drove. Only the parts that are known. */
export function dvirLine(d = {}) {
  return [
    d.firstReported ? fmtDate(d.firstReported) : "",
    sayTrip(d.inspectionType),
    d.odometer != null ? `${nf(d.odometer, 0)} mi` : "",
    d.driver || "",
  ].filter(Boolean).join(" · ");
}

/* On a work order raised from a DVIR defect: the driver's write-up and
   photo, so the mechanic sees what the driver saw. Nothing when the
   order did not come from a Motive defect. */
export function DvirOnOrder({ defectKey, Block }) {
  const [d, setD] = useState(null);
  const [url, setUrl] = useState("");

  useEffect(() => {
    let live = true;
    if (!/^motive:/.test(defectKey || "")) return undefined;
    shop.defectByKey(defectKey)
      .then(async (row) => {
        if (!live || !row) return;
        setD(row);
        if (row.photoPath) {
          const links = await shop.dvirPhotoLinks([row.photoPath]).catch(() => new Map());
          if (live) setUrl(links.get(row.photoPath) || "");
        }
      })
      .catch(() => {});
    return () => { live = false; };
  }, [defectKey]);

  if (!d) return null;
  const line = dvirLine(d);
  return (
    <Block title="From the driver's DVIR">
      <div style={{ display: "flex", gap: 14, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 240px", minWidth: 0 }}>
          {d.note && (
            <div style={{ fontSize: 13.5, color: C.ink, lineHeight: 1.55 }}>{d.note}</div>
          )}
          {line && (
            <div style={{ fontFamily: FM, fontSize: 11.5, color: C.muted, marginTop: 4 }}>{line}</div>
          )}
          {d.location && (
            <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{d.location}</div>
          )}
          {!d.photoPath && d.photoChecked && (
            <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>No photo on the DVIR.</div>
          )}
        </div>
        <DvirThumb url={url} label={`${d.unit} — ${d.category || "defect"}`} size={140} />
      </div>
    </Block>
  );
}
