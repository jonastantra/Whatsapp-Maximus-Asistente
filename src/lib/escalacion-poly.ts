import type { Message } from "./db";

const HANDOFF_REPLY =
  "Ya pasé tu conversación con un asesor de Maximus para revisarlo a detalle y darte solución enseguida.";

const FRUSTRATION_RE =
  /(\bya te dije\b|\bte acabo de decir\b|\bno me entiendes\b|\botra vez lo mismo\b|\bno me resuelves\b|\beres un bot\b|\bhablar con (un |una )?(humano|asesor|persona|alguien)\b|\bp[aá]same con (un |una )?(humano|asesor|persona|alguien)\b|\bquiero (un |una )?(humano|asesor|persona)\b|\batenci[oó]n personalizada\b)/i;

const BOT_UNRESOLVED_RE =
  /(un asesor necesita confirmar|d[eé]jame confirmar|no tengo ese dato|no cuento con esa informaci[oó]n|un asesor te ayudar[aá]|un asesor la revisar[aá])/i;

const ESCALAR_TAG_RE = /^\s*\[\[ESCALAR_POLY:\s*([^\]]{2,100})\]\]\s*/i;

function normTokens(s: string): Set<string> {
  const clean = (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .trim();
  const toks = clean.split(/\s+/).filter((t) => t.length >= 3);
  return new Set(toks);
}

function jaccard(a: string, b: string): number {
  const sa = normTokens(a);
  const sb = normTokens(b);
  if (sa.size < 3 || sb.size < 3) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  const union = sa.size + sb.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function extraerContextoCliente(history: Message[]): string {
  const userMsgs = history.filter((m) => m.role === "user").map((m) => m.content || "");
  if (!userMsgs.length) return "";
  const allUser = userMsgs.join(" \n ");
  const datos: string[] = [];

  const cpMatch = allUser.match(/\b(\d{5})\b/);
  if (cpMatch) datos.push(`Código postal mencionado: ${cpMatch[1]}`);

  const pedidoMatch = allUser.match(/#\s*(\d{3,6})\b|\bpedido\s*(?:n[uú]mero|no\.?|#)?\s*(\d{3,6})\b/i);
  if (pedidoMatch) datos.push(`Pedido mencionado: #${pedidoMatch[1] || pedidoMatch[2]}`);

  const productos: string[] = [];
  if (/b[aá]lsamo\s*negro|20%|negro/i.test(allUser)) productos.push("Bálsamo Negro");
  if (/b[aá]lsamo\s*amarillo|10%|amarillo/i.test(allUser)) productos.push("Bálsamo Amarillo");
  if (/t[oó]nico|booster/i.test(allUser)) productos.push("Tónico Booster");
  if (/dermaroller/i.test(allUser)) productos.push("Dermaroller");
  if (/s[eé]rum|cejas/i.test(allUser)) productos.push("Sérum de cejas");
  if (productos.length) datos.push(`Productos de interés: ${productos.join(", ")}`);

  if (/comprobante|transferencia|dep[oó]sito|ya pagu[eé]|captura/i.test(allUser)) {
    datos.push("El cliente ya mencionó pago/comprobante.");
  }
  if (/calle|colonia|av\.|avenida|municipio|alcald[ií]a|estado/i.test(allUser)) {
    datos.push("El cliente ya proporcionó datos de dirección en el historial.");
  }

  if (!datos.length) return "";
  return [
    "DATOS YA PROPORCIONADOS POR EL CLIENTE EN ESTE CHAT (LEER ANTES DE RESPONDER Y NO VOLVER A PEDIRLOS):",
    ...datos.map((d) => `- ${d}`),
  ].join("\n");
}

export function detectarEscalacionPreLLM(
  text: string,
  history: Message[],
): { reason: string; reply: string } | null {
  if (FRUSTRATION_RE.test(text || "")) {
    return { reason: "cliente_molesto_o_pide_humano", reply: HANDOFF_REPLY };
  }

  // Check if customer repeated essentially the same question after a bot reply
  const prevUserMsgs = history.filter((m) => m.role === "user");
  const prevBotMsgs = history.filter((m) => m.role === "assistant");
  if (prevUserMsgs.length >= 2 && prevBotMsgs.length >= 1) {
    const previousUser = prevUserMsgs[prevUserMsgs.length - 2]?.content || "";
    if (jaccard(text, previousUser) >= 0.65) {
      return { reason: "cliente_repite_pregunta", reply: HANDOFF_REPLY };
    }
  }

  // Check if the last 2 assistant messages were already unresolved handoff/confirm placeholders
  if (prevBotMsgs.length >= 2) {
    const lastTwo = prevBotMsgs.slice(-2);
    if (lastTwo.every((m) => BOT_UNRESOLVED_RE.test(m.content || ""))) {
      return { reason: "bot_sin_resolver_2_intentos", reply: HANDOFF_REPLY };
    }
  }

  return null;
}

export function procesarRespuestaEscalacion(
  replyText: string,
  history: Message[],
): { escalated: boolean; reason?: string; cleanText: string } {
  const raw = (replyText || "").trim();
  const tagMatch = raw.match(ESCALAR_TAG_RE);
  if (tagMatch) {
    const reason = tagMatch[1].trim().slice(0, 80) || "escalado_por_bot";
    const stripped = raw.replace(ESCALAR_TAG_RE, "").trim();
    return {
      escalated: true,
      reason,
      cleanText: stripped || HANDOFF_REPLY,
    };
  }

  // Detect repetitive bot loop (candidate reply very similar to last 2 assistant replies)
  const lastBotReplies = history
    .filter((m) => m.role === "assistant")
    .slice(-2)
    .map((m) => m.content || "");
  for (const prev of lastBotReplies) {
    if (jaccard(raw, prev) >= 0.72) {
      return {
        escalated: true,
        reason: "ciclo_bot_repetitivo",
        cleanText: HANDOFF_REPLY,
      };
    }
  }

  return { escalated: false, cleanText: raw };
}
