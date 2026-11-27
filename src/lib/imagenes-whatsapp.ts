import { downloadMediaMessage, type WAMessage } from "baileys";
import { saveMessageImage, appendImageDescription } from "./db";

const LIMIT = 10 * 1024 * 1024;

export function imageMime(data: Buffer): string | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (data.length >= 8 && data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  if (data.length >= 12 && data.toString("ascii",0,4) === "RIFF" && data.toString("ascii",8,12) === "WEBP") return "image/webp";
  return null;
}

export async function guardarImagenWhatsApp(messageId: number, msg: WAMessage): Promise<void> {
  // No guardar imágenes que WhatsApp marca como de visualización única.
  const wrapped = msg.message?.ephemeralMessage?.message ?? msg.message;
  if (!wrapped || wrapped.viewOnceMessage || wrapped.viewOnceMessageV2 || wrapped.viewOnceMessageV2Extension) return;
  const image = wrapped.imageMessage;
  if (!image || image.viewOnce) return;
  const length = Number(image.fileLength ?? 0);
  if (length > LIMIT) throw new Error("Imagen excede el límite de 10 MB");
  const stream = await downloadMediaMessage(msg, "stream", {});
  const timer = setTimeout(() => stream.destroy(new Error("Tiempo de descarga agotado")), 30000);
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream) {
      const part = Buffer.from(chunk);
      size += part.length;
      if (size > LIMIT) { stream.destroy(); throw new Error("Imagen excede el límite de 10 MB"); }
      chunks.push(part);
    }
    const data = Buffer.concat(chunks);
    const mime = imageMime(data);
    if (!mime) throw new Error("Formato de imagen no admitido");
    saveMessageImage(messageId, mime, data);
    void describirImagenConIA(messageId, mime, data);
  } finally { clearTimeout(timer); }
}

async function describirImagenConIA(messageId: number, mime: string, data: Buffer): Promise<void> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey || apiKey === "sk-or-..." || data.length > 3 * 1024 * 1024) return;
  try {
    const b64 = data.toString("base64");
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 14000);
    const resp = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "openai/gpt-4o-mini",
        max_tokens: 140,
        messages: [{
          role: "user",
          content: [
            {
              type: "text",
              text: "Describe brevemente en espanol (max 2 frases) esta imagen enviada por un cliente de una tienda de minoxidil/balsamos. Si es comprobante de pago indica banco, monto y fecha. Si es foto de producto o pedido indica que producto y cuantas piezas se ven.",
            },
            { type: "image_url", image_url: { url: `data:${mime};base64,${b64}` } },
          ],
        }],
      }),
    });
    clearTimeout(t);
    if (!resp.ok) return;
    const j = await resp.json() as { choices?: Array<{ message?: { content?: string } }> };
    const desc = j?.choices?.[0]?.message?.content?.trim();
    if (desc) appendImageDescription(messageId, desc);
  } catch {
    // No bloquear nunca la recepcion si falla vision
  }
}
