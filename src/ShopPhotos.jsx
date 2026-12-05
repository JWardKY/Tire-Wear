import React, { useState, useEffect, useRef, useCallback } from "react";
import { C, FD, FM } from "./theme.js";
import { Modal, Btn, inp, fmtDate, linkBtn } from "./ui.jsx";
import { DvirThumb } from "./DvirPhoto.jsx";
import * as photos from "./photoData.js";
import { sayOffline } from "./dbError.js";

/* ── Photos a mechanic takes: a part, a part number, the damage ─────
   On a work order and on a PM. One big button that opens the back
   camera; a second for a picture already on the device; a line to say
   what it is. Shrunk on the device before it goes anywhere, so it uploads
   over one bar of shop Wi-Fi. */

/* Picks a photo and asks what it is. Hands back { photo, caption } and
   leaves storing it to the caller, because a PM's photo is kept until
   the PM itself is saved. */
export function TakePhotoDialog({ title, sub, onClose, onSave, saveLabel = "SAVE PHOTO" }) {
  const [photo, setPhoto] = useState(null);
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const camera = useRef(null);
  const library = useRef(null);

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErr(""); setBusy(true);
    try { setPhoto(await photos.shrinkPhoto(file)); }
    catch (x) { setErr(x.message || String(x)); }
    finally { setBusy(false); }
  };

  const save = async () => {
    setErr(""); setBusy(true);
    try { await onSave({ photo, caption: caption.trim() }); }
    catch (x) { setErr(sayOffline(x) || x.message || String(x)); setBusy(false); }
  };

  return (
    <Modal title={title} sub={sub} onClose={onClose} width={560}>
      <input ref={camera} type="file" accept="image/*" capture="environment"
        aria-label="Camera" onChange={pick} style={{ display: "none" }} />
      <input ref={library} type="file" accept="image/*"
        aria-label="Photo library" onChange={pick} style={{ display: "none" }} />
      {err && (
        <div style={{ background: C.pull, color: "#fff", padding: "8px 12px", borderRadius: 4,
          marginBottom: 12, fontSize: 13, lineHeight: 1.5 }}>{err}</div>
      )}
      {!photo ? (
        <div style={{ display: "grid", gap: 10 }}>
          <p style={{ fontSize: 13.5, color: C.ink, lineHeight: 1.6, margin: 0 }}>
            Get the part number in focus if there is one — close up, in good light.
          </p>
          <button onClick={() => camera.current?.click()} disabled={busy}
            style={{ padding: "18px 12px", borderRadius: 8, border: "none", cursor: "pointer",
              background: C.green700, color: "#fff", fontFamily: FD, fontSize: 19,
              fontWeight: 700, letterSpacing: "0.05em", opacity: busy ? 0.5 : 1 }}>
            {busy ? "PREPARING THE PHOTO…" : "TAKE A PHOTO"}
          </button>
          <Btn tone="ghost" disabled={busy} onClick={() => library.current?.click()}>
            USE A PHOTO ALREADY TAKEN
          </Btn>
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
            <Btn tone="ghost" onClick={onClose}>CANCEL</Btn>
          </div>
        </div>
      ) : (
        <>
          <img src={photo.url} alt="The photo"
            style={{ width: "100%", maxHeight: 320, objectFit: "contain", display: "block",
              background: "#111", borderRadius: 6 }} />
          <label style={{ display: "block", fontSize: 12.5, color: C.muted, marginTop: 12 }}>
            What is it? (optional)
            <input value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={200}
              placeholder="e.g. part number off the tag, which side, what broke"
              style={{ ...inp, marginTop: 4, fontSize: 16 }} />
          </label>
          <div className="flex flex-wrap justify-end" style={{ gap: 8, marginTop: 14 }}>
            <Btn tone="ghost" disabled={busy} onClick={() => setPhoto(null)}>RETAKE</Btn>
            <Btn tone="ghost" disabled={busy} onClick={onClose}>CANCEL</Btn>
            <Btn disabled={busy} onClick={save}>{busy ? "SAVING…" : saveLabel}</Btn>
          </div>
        </>
      )}
    </Modal>
  );
}

/* A row of thumbnails, each with what it is and who took it. */
export function PhotoStrip({ list = [], onRemove, size = 96 }) {
  const [removing, setRemoving] = useState(null);
  if (!list.length) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
      {list.map((p) => (
        <div key={p.id || p.path || p.key} style={{ width: size }}>
          {p.url
            ? <DvirThumb url={p.url} label={p.caption || "Photo"} size={size} />
            : <div style={{ width: size, height: size, borderRadius: 6, background: C.paper,
                border: `1px solid ${C.line}` }} />}
          {p.caption && (
            <div style={{ fontSize: 11.5, color: C.ink, marginTop: 3, lineHeight: 1.35,
              wordBreak: "break-word" }}>{p.caption}</div>
          )}
          {(p.who || p.at) && (
            <div style={{ fontFamily: FM, fontSize: 10.5, color: C.muted, marginTop: 1 }}>
              {[p.at ? fmtDate(String(p.at).slice(0, 10)) : "", p.who].filter(Boolean).join(" · ")}
            </div>
          )}
          {onRemove && (removing === (p.id || p.key) ? (
            <div style={{ fontSize: 11.5, marginTop: 2 }}>
              <button className="text-link" style={{ ...linkBtn, fontSize: 11.5, color: C.pull }}
                onClick={() => { setRemoving(null); onRemove(p); }}>Remove it</button>
              {" · "}
              <button className="text-link" style={{ ...linkBtn, fontSize: 11.5, color: C.muted }}
                onClick={() => setRemoving(null)}>Keep</button>
            </div>
          ) : (
            <button className="text-link no-print" style={{ ...linkBtn, fontSize: 11.5, color: C.muted, marginTop: 2 }}
              onClick={() => setRemoving(p.id || p.key)}>Remove</button>
          ))}
        </div>
      ))}
    </div>
  );
}

/* The Photos block on a work order's page. */
export function OrderPhotos({ w, who, Block, canAdd = true }) {
  const [list, setList] = useState(null);
  const [taking, setTaking] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(() => {
    photos.photosForOrder(w.wo)
      .then((r) => { setList(r); setErr(""); })
      .catch((e) => { setList([]); setErr(sayOffline(e, "load") || e.message || String(e)); });
  }, [w.wo]);
  useEffect(() => { load(); }, [load]);

  return (
    <Block title={`Photos${list?.length ? ` · ${list.length}` : ""}`}>
      {err && <div style={{ color: C.pull, fontSize: 13, marginBottom: 8 }}>{err}</div>}
      {list && !list.length && (
        <div style={{ fontSize: 13, color: C.muted, marginBottom: canAdd ? 8 : 0 }}>
          No photos yet. A picture of the part or its part number saves a trip back to the truck.
        </div>
      )}
      <PhotoStrip list={list || []} onRemove={canAdd ? async (p) => {
        try { await photos.deletePhoto(p.id); load(); }
        catch (e) { setErr(sayOffline(e) || e.message || String(e)); }
      } : null} />
      {canAdd && (
        <div className="no-print" style={{ marginTop: list?.length ? 10 : 0 }}>
          <Btn tone="ghost" onClick={() => setTaking(true)}>ADD A PHOTO</Btn>
        </div>
      )}
      {taking && (
        <TakePhotoDialog title={`Photo for ${w.wo}`} sub={`${w.unit || "shop job"} · ${w.title}`}
          onClose={() => setTaking(false)}
          onSave={async ({ photo, caption }) => {
            await photos.addPhoto({ photo, workOrder: w.wo, vehId: w.vehId, unit: w.unit, caption, who });
            setTaking(false);
            load();
          }} />
      )}
    </Block>
  );
}
