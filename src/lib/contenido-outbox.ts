import fs from "node:fs";
import path from "node:path";

export function contenidoOutbox(item: {
  content: string;
  shipment_pdf_path?: string | null;
  media_path?: string | null;
  media_mime?: string | null;
  media_type?: string | null;
}) {
  if (item.media_path) {
    const buf = fs.readFileSync(item.media_path);
    if (buf.length === 0) throw new Error("Archivo multimedia vacío");
    const mtype = (item.media_type || "").toLowerCase();
    const mime = item.media_mime || (mtype === "image" ? "image/jpeg" : mtype === "audio" ? "audio/ogg; codecs=opus" : "application/octet-stream");
    const caption = item.content?.trim() || undefined;
    if (mtype === "image" || mime.startsWith("image/")) {
      return { image: buf, mimetype: mime, caption };
    }
    if (mtype === "audio" || mime.startsWith("audio/")) {
      return { audio: buf, mimetype: mime, ptt: true };
    }
    return {
      document: buf,
      mimetype: mime,
      fileName: path.basename(item.media_path) || "archivo",
      caption,
    };
  }
  if (!item.shipment_pdf_path) return { text: item.content };
  const document = fs.readFileSync(item.shipment_pdf_path);
  if (document.subarray(0, 5).toString() !== "%PDF-") throw new Error("Guía PDF inválida");
  return { document, mimetype: "application/pdf", fileName: "guia-envio.pdf", caption: item.content };
}
