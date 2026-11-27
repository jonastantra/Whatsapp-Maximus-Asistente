import fs from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";

const INICIOS_STATE = "/home/jon/.local/share/maximus-whatsapp/inicios-texto-libre.json";
const CONTACTOS_COLA = "/home/jon/.local/share/maximus-whatsapp/contactos-pendientes.jsonl";
const BAJAS_FILE = "/home/jon/servidor/carritos/bajas.txt";
const TELEFONOS_PROPIOS = new Set(["5569380408", "5641989504"]);
const ESPACIADO_SEG = 600;
const TOPE_DIA = 25;

function normTel10(raw: string): string | null {
  const d = String(raw || "").replace(/\D/g, "");
  if (d.length === 13 && d.startsWith("521")) return d.slice(3);
  if (d.length === 12 && d.startsWith("52")) return d.slice(2);
  if (d.length === 10) return d;
  return null;
}

function enBajas(tel10: string): boolean {
  try {
    const lines = fs.readFileSync(BAJAS_FILE, "utf-8").split(/\r?\n/);
    return lines.some((ln) => normTel10(ln) === tel10);
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      telefono?: unknown;
      nombre?: unknown;
      texto?: unknown;
      motivo?: unknown;
    };
    const tel10 = normTel10(typeof body.telefono === "string" ? body.telefono : "");
    if (!tel10 || TELEFONOS_PROPIOS.has(tel10)) {
      return NextResponse.json({ error: "Teléfono mexicano de 10 dígitos inválido." }, { status: 400 });
    }
    if (enBajas(tel10)) {
      return NextResponse.json({ error: "Ese número está en la lista de bajas." }, { status: 403 });
    }
    const texto = typeof body.texto === "string" ? body.texto.trim() : "";
    if (!texto || texto.length > 1200) {
      return NextResponse.json({ error: "Escribe un mensaje (máx. 1,200 caracteres)." }, { status: 400 });
    }
    const nombre = typeof body.nombre === "string" ? body.nombre.trim().slice(0, 80) : "";
    const motivo = typeof body.motivo === "string" ? body.motivo.trim().slice(0, 160) : "Inicio manual desde panel";

    const db = getDb();
    const nowTs = Math.floor(Date.now() / 1000);
    const hoy = new Date((nowTs - 6 * 3600) * 1000).toISOString().slice(0, 10);

    // Search existing conversation by last 10 digits
    const existing = db
      .prepare(
        `SELECT id, phone, codigo, name FROM conversations
         WHERE phone LIKE ? OR COALESCE(alternate_jid, '') LIKE ?
         ORDER BY last_message_at DESC, id DESC LIMIT 1`,
      )
      .get(`%${tel10}%`, `%${tel10}%`) as { id: number; phone: string; codigo: string | null; name: string | null } | undefined;

    let st = { fecha: hoy, hoy: 0, ultimo_ts: 0 };
    try {
      const loaded = JSON.parse(fs.readFileSync(INICIOS_STATE, "utf-8")) as { fecha?: string; hoy?: number; ultimo_ts?: number };
      if (loaded.fecha === hoy) {
        st = { fecha: hoy, hoy: Number(loaded.hoy || 0), ultimo_ts: Number(loaded.ultimo_ts || 0) };
      } else {
        st.ultimo_ts = Number(loaded.ultimo_ts || 0);
      }
    } catch {
      // estado inicial
    }

    if (!existing && st.hoy >= TOPE_DIA) {
      return NextResponse.json(
        { error: `Tope diario operativo alcanzado (${st.hoy}/${TOPE_DIA}).` },
        { status: 429 },
      );
    }

    let nextAttempt = nowTs;
    let espaciadoSeg = 0;
    if (!existing && st.ultimo_ts > 0 && nowTs - st.ultimo_ts < ESPACIADO_SEG) {
      nextAttempt = st.ultimo_ts + ESPACIADO_SEG;
      espaciadoSeg = Math.max(0, nextAttempt - nowTs);
    }

    const jid521 = `521${tel10}@s.whatsapp.net`;
    const jid52 = `52${tel10}@s.whatsapp.net`;
    let chatId: number;
    let codigo: string | null = null;
    let targetPhone = jid521;
    const chatNuevo = !existing;

    if (chatNuevo) {
      const ins = db
        .prepare(
          `INSERT INTO conversations (phone, name, mode, last_message_at, created_at, alternate_jid, mode_changed_at)
           VALUES (?, ?, 'HUMAN', ?, ?, ?, ?)`,
        )
        .run(jid521, nombre || null, nowTs, nowTs, jid52, nowTs);
      chatId = Number(ins.lastInsertRowid);
      const yymmdd = hoy.slice(2).replace(/-/g, "");
      codigo = `${yymmdd}.${chatId}`;
      try {
        db.prepare("UPDATE conversations SET codigo = COALESCE(codigo, ?) WHERE id = ?").run(codigo, chatId);
      } catch {
        // opcional
      }
    } else {
      chatId = existing.id;
      codigo = existing.codigo;
      targetPhone = existing.phone;
      db.prepare(
        `UPDATE conversations
         SET mode = 'HUMAN', mode_changed_at = ?, last_message_at = ?,
             name = CASE WHEN COALESCE(TRIM(name), '') = '' AND ? <> '' THEN ? ELSE name END
         WHERE id = ?`,
      ).run(nowTs, nowTs, nombre, nombre, chatId);
    }

    const mRes = db
      .prepare("INSERT INTO messages (conversation_id, role, content, created_at, sender_label) VALUES (?, 'human', ?, ?, 'Humano')")
      .run(chatId, texto, nowTs);
    const messageId = Number(mRes.lastInsertRowid);

    const oRes = db
      .prepare(
        `INSERT INTO outbox (conversation_id, phone, content, sent, created_at, message_id, status, delivery_status, attempts, next_attempt_at)
         VALUES (?, ?, ?, 0, ?, ?, 'pending', 'pending', 0, ?)`,
      )
      .run(chatId, targetPhone, texto, nowTs, messageId, nextAttempt);
    const outboxId = Number(oRes.lastInsertRowid);

    if (chatNuevo) {
      st.hoy += 1;
      st.ultimo_ts = Math.max(nowTs, nextAttempt);
      fs.writeFileSync(INICIOS_STATE, JSON.stringify(st), "utf-8");
    }

    try {
      const entry = {
        ts: new Date().toISOString().slice(0, 19).replace("T", " "),
        telefono: `+52${tel10}`,
        tel10,
        nombre: codigo ? `${codigo} ${nombre || "Cliente"}`.trim() : nombre || `Cliente ${tel10}`,
        chat_id: chatId,
        codigo,
        motivo,
        quien: "panel",
      };
      fs.appendFileSync(CONTACTOS_COLA, JSON.stringify(entry) + "\n", "utf-8");
    } catch {
      // opcional
    }

    return NextResponse.json({
      ok: true,
      conversationId: chatId,
      chatNuevo,
      codigo,
      telefono: `+52${tel10}`,
      messageId,
      outboxId,
      espaciadoSeg,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "No se pudo iniciar la conversación." },
      { status: 500 },
    );
  }
}
