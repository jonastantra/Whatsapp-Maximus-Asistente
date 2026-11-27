import { spawn } from "node:child_process";
import type { WASocket, WAMessage } from "baileys";
import {
  enqueueOutbox,
  enqueueAiReplyIfCurrent,
  getBotSettings,
  getActivePromotion,
  listCatalogItems,
  searchRelevantCatalog,
  getConversationById,
  getLastOutboundMessage,
  getOrCreateConversation,
  getRecentHistory,
  hasRecentMessageWithContent,
  insertMessage,
  insertInboundTextOnce,
  registerUncaptionedImage,
  imageMessageIdForEvent,
  setMode,
  markEscalatedForPoly,
  clearEscalatedForPoly,
  openPostventaIncidentIfNone,
} from "../db";
import { botLog } from "../bot-log";
import { generateReply } from "../openrouter";
import { detectarEscalacionPreLLM, procesarRespuestaEscalacion } from "../escalacion-poly";
import { replyWithRecovery, subscriptionFallback } from "../respaldo-suscripcion";
import { getHumanHandoff, getOwnerAlertReason, notifyOwner } from "../alerts";
import { tryHandleOwnerCommand } from "../owner-commands";
import { bloquearCobroNoVerificado, precioNoRegistrado, promocionVigente } from "../seguridad-respuesta";
import { textoEstadoCitado } from "../contexto-estado";
import { consultaHorario, respuestaHorario } from "../horario-sucursal";
import { guardarImagenWhatsApp } from "../imagenes-whatsapp";
import {
  alternateJid,
} from "../whatsapp-identity";


function pingPolyInmediato(chatId: number, motivo: string, detalle: string): void {
  if (process.env.NODE_ENV === "test" || process.env.MAXIMUS_SKIP_POLY_PING === "1") return;
  try {
    const child = spawn(
      "/usr/bin/python3",
      [
        "/home/jon/servidor/despertador-poly.py",
        "--inmediato",
        "--chat-id",
        String(chatId),
        "--motivo",
        motivo,
        "--detalle",
        detalle.replace(/\s+/g, " ").trim().slice(0, 260),
      ],
      { detached: true, stdio: "ignore" },
    );
    child.unref();
  } catch {
    // No bloquear el bot si falla el aviso inmediato
  }
}

function extractText(msg: WAMessage): string | null {
  const message =
    msg.message?.ephemeralMessage?.message ??
    msg.message?.viewOnceMessage?.message ??
    msg.message?.viewOnceMessageV2?.message ??
    msg.message?.viewOnceMessageV2Extension?.message ??
    msg.message;

  return (
    message?.conversation?.trim() ||
    message?.extendedTextMessage?.text?.trim() ||
    message?.imageMessage?.caption?.trim() ||
    message?.videoMessage?.caption?.trim() ||
    message?.documentMessage?.caption?.trim() ||
    message?.documentWithCaptionMessage?.message?.documentMessage?.caption?.trim() ||
    message?.buttonsResponseMessage?.selectedDisplayText?.trim() ||
    message?.templateButtonReplyMessage?.selectedDisplayText?.trim() ||
    message?.listResponseMessage?.title?.trim() ||
    null
  );
}

function extractPhone(remoteJid: string): string {
  return remoteJid;
}

function containsImage(msg: WAMessage): boolean {
  const inner = msg.message?.ephemeralMessage?.message ?? msg.message?.viewOnceMessage?.message ?? msg.message?.viewOnceMessageV2?.message ?? msg.message?.viewOnceMessageV2Extension?.message ?? msg.message;
  return !!inner?.imageMessage;
}

function isPrivateChatJid(remoteJid: string): boolean {
  return (
    remoteJid.endsWith("@s.whatsapp.net") ||
    remoteJid.endsWith("@lid")
  );
}

function etiquetaModelo(usedFallback: boolean): string {
  if (usedFallback) return "IA · Codex (Respaldo)";
  const raw = (process.env.OPENROUTER_MODEL || "deepseek").toLowerCase();
  if (raw.includes("deepseek")) return "Leti";
  if (raw.includes("gpt-4o")) return "IA · GPT-4o";
  if (raw.includes("claude")) return "IA · Claude";
  if (raw.includes("gemini")) return "IA · Gemini";
  return `IA · ${raw.split("/").pop() || "LLM"}`;
}

export async function handleIncomingMessage(
  sock: WASocket,
  msg: WAMessage,
): Promise<void> {
  const remoteJid = msg.key.remoteJid;
  if (!remoteJid) {
    botLog("[bot] Mensaje ignorado: remoteJid vacío", {
      id: msg.key.id,
      fromMe: msg.key.fromMe,
    });
    return;
  }
  if (remoteJid.endsWith("@g.us")) {
    botLog(`[bot] Mensaje ignorado: grupo ${remoteJid}`);
    return;
  }
  if (!isPrivateChatJid(remoteJid)) {
    botLog(`[bot] Mensaje ignorado: JID no soportado ${remoteJid}`, {
      id: msg.key.id,
      messageKeys: msg.message ? Object.keys(msg.message) : [],
    });
    return;
  }

  const text = extractText(msg);
  if (!text) {
    const inner = msg.message?.ephemeralMessage?.message ?? msg.message?.viewOnceMessage?.message ?? msg.message?.viewOnceMessageV2?.message ?? msg.message?.viewOnceMessageV2Extension?.message ?? msg.message;
    if (inner?.imageMessage && msg.key.id) {
      const conversation = getOrCreateConversation(remoteJid, msg.key.fromMe ? undefined : msg.pushName, alternateJid({ remoteJid, remoteJidAlt: msg.key.remoteJidAlt }));
      const timestamp = Number(msg.messageTimestamp ?? 0);
      const age = Math.floor(Date.now() / 1000) - timestamp;
      const fresh = Number.isFinite(timestamp) && timestamp > 0 && age >= -120 && age <= 900;
      const shouldAlert = !msg.key.fromMe && fresh && conversation.mode === "AI" && getBotSettings().ai_paused !== 1;
      const inserted = registerUncaptionedImage(conversation.id, remoteJid, msg.key.id, !!msg.key.fromMe, fresh);
      const savedMessageId = inserted ? imageMessageIdForEvent(msg.key.id) : null;
      if (fresh && savedMessageId) void guardarImagenWhatsApp(savedMessageId, msg).catch(() => botLog("[bot] No se pudo guardar imagen; el mensaje se conserva."));
      if (inserted && shouldAlert) void notifyOwner(sock, remoteJid, msg.pushName, "El cliente envió una imagen; revísala en el panel.", "imagen", conversation.id);
      botLog("[bot] Imagen sin texto registrada; respuesta sujeta a modo y vigencia.");
      return;
    }
    const mediaLabel = inner?.documentMessage ? "[Documento recibido]" : inner?.audioMessage ? "[Nota de voz recibida]" : null;
    if (mediaLabel && msg.key.id && !msg.key.fromMe) {
      const conversation = getOrCreateConversation(remoteJid, msg.pushName, alternateJid({ remoteJid, remoteJidAlt: msg.key.remoteJidAlt }));
      const inboundId = insertInboundTextOnce(conversation.id, msg.key.id, mediaLabel);
      if (inboundId !== null) {
        void notifyOwner(sock, remoteJid, msg.pushName, mediaLabel, "atencion", conversation.id);
        const cs = getBotSettings();
        const cc = getConversationById(conversation.id);
        if (cs.ai_paused !== 1 && cc && cc.mode === "AI") {
          const reply = "Recibimos tu archivo/audio. Un asesor lo revisará enseguida; si gustas, escríbeme también por texto tu duda o pedido para ayudarte más rápido.";
          if (enqueueAiReplyIfCurrent(conversation.id, inboundId, remoteJid, reply, "Bot · Regla automática")) {
            setMode(conversation.id, "HUMAN");
          }
        }
      }
      return;
    }
    botLog(`[bot] Mensaje ignorado: sin texto de ${remoteJid}`, {
      id: msg.key.id,
      messageKeys: msg.message ? Object.keys(msg.message) : [],
    });
    return;
  }

  const otherJid = alternateJid({
    remoteJid,
    remoteJidAlt: msg.key.remoteJidAlt,
  });
  const phone = extractPhone(remoteJid);
  botLog(`[bot] ← Mensaje de ${phone}: "${text}"`, {
    remoteJid,
    remoteJidAlt: msg.key.remoteJidAlt,
    fromMe: msg.key.fromMe,
  });

  if (await tryHandleOwnerCommand(sock, msg, text)) {
    return;
  }

  // En mensajes propios pushName es el nombre de la cuenta («Maximus Inc»); no debe pisar el nombre del cliente.
  const conversation = getOrCreateConversation(phone, msg.key.fromMe ? undefined : msg.pushName, otherJid);
  const prevLastAt = conversation.last_message_at || 0;

  if (msg.key.fromMe) {
    const alreadySaved = hasRecentMessageWithContent(
      conversation.id,
      ["human", "assistant"],
      text,
      180,
    );

    if (alreadySaved) {
      if (hasRecentMessageWithContent(conversation.id, ["human"], text, 180)) {
        setMode(conversation.id, "HUMAN");
      }
      botLog(`[bot] Mensaje propio ya registrado para ${phone}.`);
      return;
    }

    const humanMessageId = insertMessage(conversation.id, "human", text, "Humano · Celular");
    if (containsImage(msg)) void guardarImagenWhatsApp(humanMessageId,msg).catch(() => botLog("[bot] No se pudo guardar imagen enviada."));
    setMode(conversation.id, "HUMAN");
    clearEscalatedForPoly(conversation.id);
    botLog(`[bot] Mensaje propio guardado como HUMANO para ${phone}: "${text}"`);
    return;
  }

  const estado = textoEstadoCitado(msg);
  const textWithContext = estado
    ? estado.texto
      ? `[El cliente respondió a un estado de WhatsApp (${estado.tipo}). Texto del estado citado, como referencia no verificada: ${JSON.stringify(estado.texto)}]\nMensaje del cliente: ${text}`
      : `[El cliente respondió a un estado de WhatsApp (${estado.tipo} sin texto).]\nMensaje del cliente: ${text}`
    : text;
  if (estado) botLog(`[bot] Respuesta a estado (${estado.tipo}) de ${phone}.`);
  const inboundMessageId = insertInboundTextOnce(conversation.id, msg.key.id, textWithContext);
  if (inboundMessageId === null) {
    botLog(`[bot] Mensaje repetido de ${phone}; ya estaba guardado, no se contesta otra vez.`);
    return;
  }
  if (containsImage(msg)) void guardarImagenWhatsApp(inboundMessageId,msg).catch(() => botLog("[bot] No se pudo guardar imagen recibida."));

  const currentSettings = getBotSettings();
  let currentConversation = getConversationById(conversation.id);
  if (currentConversation && (currentConversation.export_category === "personal" || currentConversation.export_category === "excluded")) {
    botLog(`[bot] Chat ${phone} marcado como ${currentConversation.export_category}; ignorado por IA.`);
    return;
  }
  if (
    currentSettings.ai_paused !== 1 &&
    currentConversation &&
    currentConversation.mode === "HUMAN" &&
    prevLastAt > 0 &&
    Math.floor(Date.now() / 1000) - prevLastAt > 12 * 3600
  ) {
    setMode(conversation.id, "AI");
    currentConversation = getConversationById(conversation.id);
    botLog(`[bot] Chat ${phone} reactivado automáticamente a AI tras >12 h sin actividad.`);
  }
  const isPolyDirect = currentConversation?.poly_direct === 1;
  if (currentSettings.ai_paused === 1 || !currentConversation || currentConversation.mode !== "AI" || isPolyDirect) {
    const cleanTxt = (text || "").trim();
    const isSimpleClose = /^(gracias|muchas gracias|ok|okay|listo|va|vale|enterado|perfecto|saludos|excelente|sale|👍|👌|🙏|✅|🤝|💐|✨)[!.,\s]*$/i.test(cleanTxt);
    const isPersonal = currentConversation?.export_category === "personal" || currentConversation?.export_category === "excluded";
    if (currentConversation && !isPersonal && (containsImage(msg) || (cleanTxt && !isSimpleClose))) {
      const det = cleanTxt || "[imagen]";
      if (isPolyDirect) {
        pingPolyInmediato(conversation.id, "cliente_en_chat_poly", det);
      } else if (currentConversation.escalated_for_poly === 1) {
        pingPolyInmediato(conversation.id, "cliente_en_chat_escalado", det);
      } else {
        const lastOut = getLastOutboundMessage(conversation.id);
        const lbl = (lastOut?.sender_label || "").toLowerCase();
        const recentPoly = !!lastOut && (lbl.includes("poly") || lbl.startsWith("agente")) && (Math.floor(Date.now() / 1000) - lastOut.created_at) < 48 * 3600;
        if (recentPoly) {
          pingPolyInmediato(conversation.id, "cliente_respondio_a_poly", det);
        } else if (containsImage(msg)) {
          pingPolyInmediato(conversation.id, "imagen_en_chat_humano", det);
        }
      }
    }
    botLog(`[bot] IA pausada, poly_direct o chat en modo HUMANO; no responder automáticamente.`);
    return;
  }

  if (containsImage(msg)) {
    const safe = "Gracias, recibimos tu imagen. Un asesor la revisará y te ayudará por aquí.";
    if (enqueueAiReplyIfCurrent(conversation.id,inboundMessageId,remoteJid,safe,"Bot · Regla automática")) {
      markEscalatedForPoly(conversation.id, "imagen_cliente");
      pingPolyInmediato(conversation.id, "imagen_cliente", text || "[imagen]");
      void notifyOwner(sock,remoteJid,msg.pushName,"El cliente envió una imagen con este mensaje: " + text,"imagen",conversation.id);
    }
    return;
  }

  const handoff = getHumanHandoff(text);
  if (consultaHorario(text) && !["salud", "postventa", "pago"].includes(handoff?.reason ?? "")) {
    enqueueAiReplyIfCurrent(conversation.id,inboundMessageId,remoteJid,respuestaHorario(),"Bot · Regla automática");
    return;
  }

  if (handoff) {
    const messageId = insertMessage(
      conversation.id,
      "assistant",
      handoff.reply,
      "Bot · Regla automática",
    );
    enqueueOutbox(
      conversation.id,
      remoteJid,
      handoff.reply,
      messageId,
    );
    markEscalatedForPoly(conversation.id, handoff.reason);
    pingPolyInmediato(conversation.id, "escalado_" + handoff.reason, text);
    if (handoff.reason === "postventa") {
      openPostventaIncidentIfNone(conversation.id, "postventa", text, "bot");
      pingPolyInmediato(conversation.id, "incidencia_postventa", text);
    }
    void notifyOwner(
      sock,
      remoteJid,
      msg.pushName,
      text,
      handoff.reason,
      conversation.id,
    );
    botLog(`[bot] Chat ${phone} derivado a HUMANO (${handoff.reason}).`);
    return;
  }

  const alertReason = getOwnerAlertReason(text);
  if (alertReason) {
    void notifyOwner(
      sock,
      remoteJid,
      msg.pushName,
      text,
      alertReason,
      conversation.id,
    );
  }

  const settings = getBotSettings();
  if (settings.ai_paused === 1) {
    botLog(`[bot] IA pausada globalmente. No responde a ${phone}.`);
    return;
  }

  const fresh = getConversationById(conversation.id);
  if (!fresh || fresh.mode !== "AI") {
    botLog(`[bot] Chat ${phone} está en modo HUMANO. No responde IA.`);
    return;
  }

  const history = getRecentHistory(conversation.id, 32);
  const preEsc = detectarEscalacionPreLLM(text, history);
  if (preEsc) {
    if (enqueueAiReplyIfCurrent(conversation.id, inboundMessageId, remoteJid, preEsc.reply, "Bot · Escalado a Poly")) {
      markEscalatedForPoly(conversation.id, preEsc.reason);
      pingPolyInmediato(conversation.id, "escalado_" + preEsc.reason, text);
      void notifyOwner(sock, remoteJid, msg.pushName, text, preEsc.reason as Parameters<typeof notifyOwner>[4], conversation.id);
      botLog(`[bot] Chat ${phone} escalado a Poly y pausado (${preEsc.reason}).`);
    }
    return;
  }
  const startedAt = Date.now();
  botLog(`[bot] llamando LLM con ${history.length} mensajes...`);

  const response=await replyWithRecovery(()=>generateReply(history,fresh),()=>subscriptionFallback(history));
  botLog(response.usedFallback ? "[bot] Se utilizó respaldo de suscripción sin herramientas." : `[bot] LLM respondió en ${Date.now() - startedAt}ms`);
  const prices = listCatalogItems().filter((item) => item.active === 1).map((item) => item.price);
  const promotion = getActivePromotion();
  const today = new Intl.DateTimeFormat("en-CA", {timeZone:"America/Mexico_City",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  if (promocionVigente(promotion.content, !!promotion.enabled, today)) prices.push(promotion.content);
  const badPrice = precioNoRegistrado(response.text, prices);
  if (badPrice || bloquearCobroNoVerificado(response.text, history)) {
    const safe = "Para darte el precio y total correctos, un asesor necesita confirmarlos antes del pago.";
    if (enqueueAiReplyIfCurrent(conversation.id,inboundMessageId,remoteJid,safe,"Bot · Regla automática")) {
      markEscalatedForPoly(conversation.id, badPrice ? "bloqueo_precio" : "bloqueo_envio");
      pingPolyInmediato(conversation.id, badPrice ? "bloqueo_precio" : "bloqueo_envio", text);
      void notifyOwner(sock,remoteJid,msg.pushName,text,"pedido",conversation.id);
      botLog(badPrice ? "[bot] La IA mencionó un precio fuera del catálogo: derivado a humano." : "[bot] Cobro de envío no verificado: derivado a humano.", { respuestaBloqueada: response.text.slice(0, 300) });
    }
    return;
  }
  const postEsc = procesarRespuestaEscalacion(response.text, history);
  const finalReply = postEsc.cleanText;
  if (postEsc.escalated) {
    if (enqueueAiReplyIfCurrent(conversation.id, inboundMessageId, remoteJid, finalReply, "Bot · Escalado a Poly")) {
      markEscalatedForPoly(conversation.id, postEsc.reason || "escalado_bot");
      pingPolyInmediato(conversation.id, "escalado_" + (postEsc.reason || "bot"), text);
      void notifyOwner(sock, remoteJid, msg.pushName, text, (postEsc.reason || "escalado_bot") as Parameters<typeof notifyOwner>[4], conversation.id);
      botLog(`[bot] Chat ${phone} escalado a Poly tras respuesta LLM (${postEsc.reason}).`);
    }
    return;
  }
  if(enqueueAiReplyIfCurrent(conversation.id,inboundMessageId,remoteJid,finalReply,etiquetaModelo(response.usedFallback))) {
    botLog(`[bot] → Respuesta encolada para ${phone}`);
  } else {
    botLog("[bot] Respuesta descartada: el chat cambió o se pausó durante la consulta.");
  }
}
