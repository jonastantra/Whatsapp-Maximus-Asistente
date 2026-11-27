import fs from "node:fs";
import path from "node:path";
import {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeWASocket,
  useMultiFileAuthState,
  type WASocket,
} from "baileys";
import pino from "pino";
import qrcodeTerminal from "qrcode-terminal";
import {
  finalizeCompletedCampaigns,
  getConnectionState,
  getDueCampaignRecipients,
  getOutgoingMessageContentByWaId,
  getOrCreateConversation,
  getPendingOutbox,
  guiaYaInformadaPorOtroMensaje,
  insertMessage,
  markCampaignRecipientFailed,
  markCampaignRecipientSent,
  markOutboxFailed,
  markOutboxSending,
  markOutboxSent,
  setConnectionState,
  conversationHasInboundUserMessage,
  updateConversationResolvedJid,
  updateOutboxDeliveryStatus,
} from "../db";
import { botLog } from "../bot-log";
import { handleIncomingMessage } from "./handler";
import { phoneNumbersMatch } from "../whatsapp-identity";
import { contenidoOutbox } from "../contenido-outbox";

export interface BaileysHandle {
  sock: WASocket;
  shutdown: (options?: { logout?: boolean }) => Promise<void>;
}

const authDir = path.resolve(process.cwd(), "auth");
const logger = pino({ level: "silent" });

let handle: BaileysHandle | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
let outboxTimer: NodeJS.Timeout | null = null;
let campaignTimer: NodeJS.Timeout | null = null;
let outboxProcessing = false;
let loggedOutReconnectAttempts = 0;
const seenMessageIds = new Set<string>();
const maxLoggedOutReconnectAttempts = 0;

type ReconnectOptions = {
  clearAuth?: boolean;
  delayMs?: number;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function phoneFromUserId(userId?: string | null): string | null {
  if (!userId) return null;
  return userId.split(":")[0]?.split("@")[0] ?? null;
}

function jidFromPhone(phone: string): string {
  if (phone.includes("@")) return phone;
  return `${phone}@s.whatsapp.net`;
}

function whatsappPhoneCandidates(phone: string): string[] {
  if (phone.includes("@")) return [phone];

  const digits = phone.replace(/\D/g, "");
  const candidates = new Set<string>();
  if (digits) candidates.add(digits);

  if (digits.length === 10) {
    candidates.add(`521${digits}`);
    candidates.add(`52${digits}`);
  }

  if (digits.length === 12 && digits.startsWith("52") && !digits.startsWith("521")) {
    candidates.add(`521${digits.slice(2)}`);
  }

  if (digits.length === 13 && digits.startsWith("521")) {
    candidates.add(`52${digits.slice(3)}`);
  }

  return [...candidates];
}

async function resolveWhatsappJid(sock: WASocket, phone: string): Promise<string> {
  const candidates = whatsappPhoneCandidates(phone);

  for (const candidate of candidates) {
    const jid = jidFromPhone(candidate);
    try {
      const result = (await sock.onWhatsApp(jid))?.[0];
      if (result?.exists && result.jid) {
        if (result.jid !== jid) {
          botLog(`[campana] JID resuelto ${phone} -> ${result.jid}`);
        }
        return result.jid;
      }
    } catch (err) {
      botLog(`[campana] No se pudo validar ${jid}`, { error: String(err) });
    }
  }

  throw new Error(`El numero no aparece activo en WhatsApp: ${phone}`);
}

class DeliveryTimeoutError extends Error {
  constructor() {
    super(
      "WhatsApp no confirmó el envío en 30 segundos; no se reintenta automáticamente para evitar duplicados.",
    );
    this.name = "DeliveryTimeoutError";
  }
}

async function withDeliveryTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new DeliveryTimeoutError()), 30000);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function processOutbox(sock: WASocket): Promise<void> {
  if (outboxProcessing) return;
  outboxProcessing = true;

  try {
    const pending = getPendingOutbox(20);

    for (const item of pending) {
      if (guiaYaInformadaPorOtroMensaje(item.id)) {
        markOutboxSent(item.id);
        botLog("[bot] Aviso de guía omitido: ya se informó en otro mensaje.");
        continue;
      }
      if (!markOutboxSending(item.id)) continue;

      try {
        const content = contenidoOutbox(item);
        let targetJid = jidFromPhone(item.phone);
        if (!targetJid.endsWith("@lid") && !conversationHasInboundUserMessage(item.conversation_id)) {
          try {
            const resolved = await resolveWhatsappJid(sock, item.phone);
            if (resolved && resolved !== targetJid) {
              botLog(`[bot] JID resuelto para chat nuevo ${item.conversation_id}: ${item.phone} -> ${resolved}`);
              targetJid = resolved;
              updateConversationResolvedJid(item.conversation_id, resolved);
            }
          } catch (resErr) {
            botLog(`[bot] Aviso resolviendo JID nuevo ${item.phone}`, { error: String(resErr) });
          }
        }
        const sent = await withDeliveryTimeout(sock.sendMessage(targetJid, content));
        markOutboxSent(item.id, sent?.key?.id);
        botLog(`[bot] → Mensaje confirmado para ${item.phone}`, {
          outboxId: item.id,
          messageId: sent?.key?.id,
          attempt: item.attempts + 1,
        });
      } catch (err) {
        const isTimeout = err instanceof DeliveryTimeoutError;
        const attempts = item.attempts + 1;
        const shouldRetry = !isTimeout && attempts < 3;
        const delaySeconds = Math.min(60, 5 * 2 ** Math.max(0, attempts - 1));
        markOutboxFailed(item.id, String(err), {
          retry: shouldRetry,
          delaySeconds: shouldRetry ? delaySeconds : 0,
        });
        botLog(`[bot] No se pudo enviar outbox ${item.id}`, {
          error: String(err),
          attempt: attempts,
          retryInSeconds: shouldRetry ? delaySeconds : null,
          uncertainDelivery: isTimeout,
        });
      }
    }
  } finally {
    outboxProcessing = false;
  }
}

async function processCampaigns(sock: WASocket): Promise<void> {
  const due = getDueCampaignRecipients(1);

  for (const item of due) {
    try {
      if (!fs.existsSync(item.image_path)) {
        throw new Error(`Imagen no encontrada: ${item.image_path}`);
      }

      const image = fs.readFileSync(item.image_path);
      if (image.length === 0) {
        throw new Error(`Imagen vacia: ${item.image_path}`);
      }

      const jid = await resolveWhatsappJid(sock, item.phone);
      const sent = await sock.sendMessage(jid, {
        image,
        mimetype: item.image_mime,
        caption: item.message,
      });
      const conversation = getOrCreateConversation(jid, item.name);
      insertMessage(conversation.id, "human", item.message);
      markCampaignRecipientSent(item.id);
      botLog(`[campana] Imagen enviada a ${item.phone} via ${jid}`, {
        campaign: item.campaign_name,
        messageId: sent?.key?.id,
        imageBytes: image.length,
        imageMime: item.image_mime,
      });
    } catch (err) {
      markCampaignRecipientFailed(item.id, String(err));
      botLog(`[campana] No se pudo enviar a ${item.phone}`, {
        error: String(err),
      });
    }
  }

  finalizeCompletedCampaigns();
}

async function fetchVersion(): Promise<[number, number, number] | undefined> {
  try {
    const fetched = await fetchLatestBaileysVersion();
    botLog(`[bot] Baileys WA version ${fetched.version.join(".")}`);
    return fetched.version;
  } catch (err) {
    botLog("[bot] No se pudo obtener última versión", { error: String(err) });
    return undefined;
  }
}

function clearReconnectTimer(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function clearOutboxTimer(): void {
  if (outboxTimer) {
    clearInterval(outboxTimer);
    outboxTimer = null;
  }
}

function clearCampaignTimer(): void {
  if (campaignTimer) {
    clearInterval(campaignTimer);
    campaignTimer = null;
  }
}

function clearAuthSession(): void {
  fs.mkdirSync(authDir, { recursive: true });

  for (const entry of fs.readdirSync(authDir)) {
    fs.rmSync(path.join(authDir, entry), { recursive: true, force: true });
  }
}

async function cleanupSocket(): Promise<void> {
  if (!handle) return;

  try {
    handle.sock.end(undefined);
  } catch {
    // Cierre defensivo: Baileys puede estar ya cerrado.
  }

  clearOutboxTimer();
  clearCampaignTimer();
  handle = null;
  await sleep(100);
}

function scheduleReconnect(code?: number, options: ReconnectOptions = {}): void {
  if (reconnectTimer) return;

  const delay = options.delayMs ?? (code === 440 ? 15000 : 5000);
  botLog(`[bot] Reconectando en ${delay / 1000}s (code=${code ?? "n/a"})`);

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void (async () => {
      try {
        await cleanupSocket();

        if (options.clearAuth) {
          clearAuthSession();
        }

        setConnectionState({
          status: "connecting",
          qr_string: null,
          ...(options.clearAuth ? { phone: null } : {}),
        });
        await startBaileys();
      } catch (err) {
        botLog("[bot] Falló el reconector", { error: String(err) });
        scheduleReconnect(code, options);
      }
    })();
  }, delay);
}

export async function startBaileys(): Promise<BaileysHandle> {
  clearReconnectTimer();
  clearOutboxTimer();
  clearCampaignTimer();
  await cleanupSocket();

  fs.mkdirSync(authDir, { recursive: true });

  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  const version = await fetchVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger,
    browser: Browsers.macOS("Desktop"),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    getMessage: async (key) => {
      if (!key.id) return undefined;
      const content = getOutgoingMessageContentByWaId(key.id);
      return content ? { conversation: content } : undefined;
    },
  });

  handle = {
    sock,
    shutdown: async (options = {}) => {
      clearReconnectTimer();
      clearOutboxTimer();
      clearCampaignTimer();

      if (options.logout) {
        try {
          await sock.logout();
        } catch {
          // Puede fallar si el socket ya no está autenticado.
        }
      }

      try {
        sock.end(undefined);
      } catch {
        // Cierre defensivo.
      }

      handle = null;
    },
  };

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("messages.update", (updates) => {
    for (const u of updates) {
      if (!u.key?.fromMe || !u.key?.id || u.update?.status == null) continue;
      const st = Number(u.update.status);
      if (st === 3) updateOutboxDeliveryStatus(u.key.id, "delivered");
      else if (st === 4 || st === 5) updateOutboxDeliveryStatus(u.key.id, "read");
      else if (st === 0) updateOutboxDeliveryStatus(u.key.id, "failed");
    }
  });

  sock.ev.on("messages.upsert", ({ messages, type }) => {
    botLog(`[bot] messages.upsert type=${type} count=${messages.length}`, {
      messages: messages.map((msg) => ({
        id: msg.key.id,
        remoteJid: msg.key.remoteJid,
        remoteJidAlt: msg.key.remoteJidAlt,
        fromMe: msg.key.fromMe,
        messageKeys: msg.message ? Object.keys(msg.message) : [],
      })),
    });
    if (type !== "notify" && type !== "append") return;

    for (const msg of messages) {
      const messageId = msg.key.id;
      const vacio = !msg.message || Object.keys(msg.message).length === 0;
      if (vacio && !msg.key.remoteJid?.endsWith("@g.us") && msg.key.remoteJid !== "status@broadcast") {
        // WhatsApp a veces entrega primero un aviso vacío (mensaje aún cifrado) y segundos después el texto real
        // con el mismo id. Si lo marcáramos como visto aquí, el texto real se tiraría y el cliente se quedaría sin respuesta.
        botLog("[bot] Mensaje aún sin descifrar; se espera la entrega real.", { id: messageId, remoteJid: msg.key.remoteJid });
        continue;
      }
      if (messageId) {
        if (seenMessageIds.has(messageId)) continue;
        seenMessageIds.add(messageId);

        if (seenMessageIds.size > 500) {
          const first = seenMessageIds.values().next().value;
          if (first) seenMessageIds.delete(first);
        }
      }

      void handleIncomingMessage(sock, msg).catch((err) => {
        botLog("[bot] Error manejando mensaje", { error: String(err) });
      });
    }
  });

  sock.ev.on("connection.update", (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      setConnectionState({ status: "qr", qr_string: qr, phone: null });
      botLog("[bot] QR recibido. Escanéalo desde el dashboard.");
      qrcodeTerminal.generate(qr, { small: true });
    }

    if (connection === "connecting") {
      const current = getConnectionState();
      if (current.status === "disconnected") {
        setConnectionState({ status: "connecting" });
      }
    }

    if (connection === "open") {
      loggedOutReconnectAttempts = 0;
      const phone = phoneFromUserId(sock.user?.id);
      setConnectionState({
        status: "connected",
        qr_string: null,
        phone,
      });
      botLog(`[bot] Conectado${phone ? ` como ${phone}` : ""}`);
      const expectedPhone = process.env.MANAGED_WHATSAPP_PHONE;
      if (
        expectedPhone &&
        phone &&
        !phoneNumbersMatch(phone, expectedPhone)
      ) {
        botLog("[bot] ADVERTENCIA: la sesión no corresponde al número administrado", {
          connectedPhone: phone,
          expectedPhone,
        });
      }

      clearOutboxTimer();
      clearCampaignTimer();
      outboxTimer = setInterval(() => {
        void processOutbox(sock);
      }, 2000);
      campaignTimer = setInterval(() => {
        void processCampaigns(sock);
      }, 5000);
    }

    if (connection === "close") {
      clearOutboxTimer();
      clearCampaignTimer();
      const code = Number(
        (lastDisconnect?.error as { output?: { statusCode?: number } })?.output
          ?.statusCode,
      );

      botLog(`[bot] Conexión cerrada. code=${code || "n/a"}`);

      if (code === DisconnectReason.loggedOut) {
        loggedOutReconnectAttempts += 1;

        if (loggedOutReconnectAttempts <= maxLoggedOutReconnectAttempts) {
          setConnectionState({ status: "connecting", qr_string: null });
          botLog(
            `[bot] WhatsApp devolvio loggedOut. Intento suave ${loggedOutReconnectAttempts}/${maxLoggedOutReconnectAttempts} sin borrar sesion.`,
          );
          scheduleReconnect(code, { delayMs: 10000 });
          return;
        }

        setConnectionState({ status: "connecting", qr_string: null, phone: null });
        botLog(
          "[bot] Sesión invalidada por WhatsApp. Se limpiará auth y se generará QR nuevo.",
        );
        scheduleReconnect(code, { clearAuth: true, delayMs: 3000 });
        return;
      }

      scheduleReconnect(code);
    }
  });

  return handle;
}
