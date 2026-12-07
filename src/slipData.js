import { supabase } from "./supabase.js";

/* Slips: the photo, reading it, and booking it on a work order.
   The matching is in slipMatch.js; this is only the I/O. */

const LONG_SIDE = 1600;

/* A phone photo is 3–12 MB. Shrunk to 1600px on its long side it is a
   few hundred KB, still sharp enough to read print, and it uploads over
   one bar of shop Wi-Fi. createImageBitmap honours the photo's rotation,
   so a slip shot in portrait is not read sideways. */
export async function shrinkPhoto(file) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("That file is not a photo this device can open. Take the picture again.");
  }
  const scale = Math.min(1, LONG_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.85));
  if (!blob) throw new Error("The photo could not be prepared. Try again.");
  const base64 = await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1]);
    r.onerror = () => rej(new Error("The photo could not be prepared. Try again."));
    r.readAsDataURL(blob);
  });
  return { blob, base64, mediaType: "image/jpeg", url: URL.createObjectURL(blob) };
}

/* ── A PDF invoice ──────────────────────────────────────────────
   A vendor's emailed invoice, dropped in. The reader takes pictures, so
   the PDF is drawn on this device into one picture: up to the first
   three pages, one under another, 1400px wide — wide enough to read a
   part number, small enough to upload. The PDF itself is kept as the
   slip's file, so the order's slip list opens the real invoice.

   pdf.js is loaded only when a PDF is actually dropped, so the app does
   not carry it for everybody who never does. */
export const PDF_PAGES = 3;
const PDF_WIDTH = 1400;
const MAX_TALL = 4200;

export const isPdf = (file) => !!file && (file.type === "application/pdf" || /\.pdf$/i.test(file.name || ""));

export async function pdfToPhoto(file) {
  let pdfjs;
  try {
    pdfjs = await import("pdfjs-dist");
    const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
  } catch {
    throw new Error("The PDF reader did not load. Check the connection and try again.");
  }
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  } catch {
    throw new Error("That PDF could not be opened. If it is password-protected, print it to a new PDF first.");
  }
  const pages = Math.min(doc.numPages, PDF_PAGES);
  const canvases = [];
  for (let i = 1; i <= pages; i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: PDF_WIDTH / base.width });
    const c = document.createElement("canvas");
    c.width = Math.round(viewport.width); c.height = Math.round(viewport.height);
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: g, viewport }).promise;
    canvases.push(c);
  }
  const total = canvases.reduce((a, c) => a + c.height, 0);
  const scale = Math.min(1, MAX_TALL / total);
  const out = document.createElement("canvas");
  out.width = Math.round(PDF_WIDTH * scale); out.height = Math.round(total * scale);
  const g = out.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, out.width, out.height);
  let y = 0;
  for (const c of canvases) {
    g.drawImage(c, 0, y, out.width, Math.round(c.height * scale));
    y += Math.round(c.height * scale);
  }
  const blob = await new Promise((res) => out.toBlob(res, "image/jpeg", 0.85));
  if (!blob) throw new Error("The PDF could not be prepared. Try again.");
  const base64 = await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1]);
    r.onerror = () => rej(new Error("The PDF could not be prepared. Try again."));
    r.readAsDataURL(blob);
  });
  return { blob, base64, mediaType: "image/jpeg", url: URL.createObjectURL(blob),
    original: { blob: file, type: "application/pdf", ext: "pdf", name: file.name || "invoice.pdf" },
    pages: doc.numPages };
}

/* A photo or a PDF, whichever it is. */
export async function prepareFile(file) {
  return isPdf(file) ? pdfToPhoto(file) : shrinkPhoto(file);
}

/* Asks the server to read it. Never writes anything. */
export async function readPhoto(wo, photo) {
  let res;
  try {
    res = await fetch("/.netlify/functions/slip-read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wo, image: photo.base64, mediaType: photo.mediaType }),
    });
  } catch {
    throw new Error("No connection. The photo is kept — try READ IT again when you have signal.");
  }
  let r = {};
  try { r = await res.json(); } catch { /* a gateway error page */ }
  if (res.status === 429 && !r.error) throw new Error("Too many slips in a minute. Wait a moment and try again.");
  if (!r.ok) throw new Error(r.error || `The slip could not be read (${res.status}).`);
  return r.slip;
}

/* The slip's id, made once per scan. crypto.randomUUID needs https,
   which the site and localhost both are; the fallback is for anything
   older. */
export function newSlipId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const safe = (s) => String(s || "").replace(/[^A-Za-z0-9-]+/g, "_").slice(0, 40);

export async function uploadPhoto(wo, blob, { type = "image/jpeg", ext = "jpg" } = {}) {
  const path = `${safe(wo)}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from("slips")
    .upload(path, blob, { contentType: type, upsert: false });
  if (error) throw error;
  return path;
}

/* What the slip keeps: the PDF itself when it came as one, else the photo. */
export async function storeSlipFile(wo, photo) {
  return photo.original
    ? uploadPhoto(wo, photo.original.blob, { type: photo.original.type, ext: photo.original.ext })
    : uploadPhoto(wo, photo.blob);
}

/* One statement in the database: new parts, receipts, issues and the
   slip record go in together or not at all. */
export async function applySlip(payload) {
  const { data, error } = await supabase.rpc("tw_apply_slip", { p: payload });
  if (error) throw error;
  return data;
}

export async function listSlips(wo) {
  if (!wo) return [];
  const { data, error } = await supabase.from("tw_slips")
    .select("id,vendor_name,doc_type,doc_number,doc_date,total,photo_path,lines,who,created_at")
    .eq("work_order", wo).order("created_at", { ascending: false });
  if (error) throw error;
  return (data || []).map((s) => ({
    id: s.id, vendor: s.vendor_name || "", docType: s.doc_type || "",
    docNumber: s.doc_number || "", docDate: s.doc_date, total: s.total == null ? null : Number(s.total),
    photoPath: s.photo_path || "", lines: Array.isArray(s.lines) ? s.lines.length : 0,
    who: s.who || "", at: s.created_at,
  }));
}

/* A link to the photo that works for ten minutes. The bucket is
   private, so an invoice is not sitting at a guessable address. */
export async function photoLink(path) {
  const { data, error } = await supabase.storage.from("slips").createSignedUrl(path, 600);
  if (error) throw error;
  return data.signedUrl;
}

/* The shops parts live in, for a new part's home. */
export function shopsOf(parts = []) {
  return [...new Set(parts.map((p) => p.shop).filter(Boolean))].sort();
}
