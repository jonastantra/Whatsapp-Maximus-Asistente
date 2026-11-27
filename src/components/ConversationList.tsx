"use client";

import { useEffect, useState } from "react";
import { nombreCliente } from "@/lib/nombre-cliente";
import type { ConversationListItem, MessageRole } from "@/lib/db";

interface ConversationListProps {
  conversations: ConversationListItem[];
  selectedId: number | null;
  onSelect: (id: number) => void;
}

function relativeTime(timestamp: number | null): string {
  if (!timestamp) return "sin mensajes";

  const diff = Math.max(0, Date.now() - timestamp * 1000);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "ahora";
  if (minutes < 60) return `hace ${minutes} min`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;

  const days = Math.floor(hours / 24);
  return `hace ${days} d`;
}

// El panel guarda a veces un código (@lid); el número real viene en alternate_jid.
function numeroVisible(c: ConversationListItem): string | null {
  for (const j of [c.phone, c.alternate_jid ?? ""]) {
    if (j.endsWith("@s.whatsapp.net")) {
      const n = j.split("@")[0];
      return n.startsWith("521") && n.length === 13 ? n.slice(3) : n;
    }
  }
  return null;
}

function etiquetaSaliente(c: ConversationListItem): string | null {
  if (c.last_message_role !== "assistant" && c.last_message_role !== "human") {
    return null;
  }
  const raw = c.last_message_sender_label?.trim();
  if (raw === "IA · DeepSeek") return "Leti";
  return raw || (c.last_message_role === "assistant" ? "Leti" : "Humano");
}

function colorEtiqueta(label: string, role: MessageRole | null): string {
  if (label.startsWith("Agente")) return "text-indigo-700";
  if (label.startsWith("Bot")) return "text-teal-700";
  if (role === "assistant") return "text-emerald-700";
  return "text-amber-700";
}

export function ConversationList({
  conversations,
  selectedId,
  onSelect,
}: ConversationListProps) {
  const [filterMode, setFilterMode] = useState<"all" | "pending" | "poly">("all");
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newTel, setNewTel] = useState("");
  const [newName, setNewName] = useState("");
  const [newMotivo, setNewMotivo] = useState("");
  const [newMsg, setNewMsg] = useState("");
  const [newBusy, setNewBusy] = useState(false);
  const [newErr, setNewErr] = useState("");

  async function submitNewChat(e: React.FormEvent) {
    e.preventDefault();
    setNewErr("");
    setNewBusy(true);
    try {
      const res = await fetch("/api/conversations/new", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ telefono: newTel, nombre: newName, motivo: newMotivo, texto: newMsg }),
      });
      const data = (await res.json()) as { conversationId?: number; error?: string };
      if (!res.ok || !data.conversationId) {
        setNewErr(data.error || "No se pudo enviar.");
        return;
      }
      setNewTel(""); setNewName(""); setNewMotivo(""); setNewMsg("");
      setNewChatOpen(false);
      onSelect(data.conversationId);
    } catch {
      setNewErr("Error de red al iniciar chat.");
    } finally {
      setNewBusy(false);
    }
  }
  const [query, setQuery] = useState("");
  const [serverIds, setServerIds] = useState<number[] | null>(null);
  const q = query.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, "");
  useEffect(() => {
    if (q.length < 2) { setServerIds(null); return; }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/conversations?q=${encodeURIComponent(q)}`, { signal: ctrl.signal, cache: "no-store" })
        .then((r) => r.json()).then((d: { ids?: number[] }) => setServerIds(d.ids ?? [])).catch(() => {});
    }, 250);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q]);
  const pending = conversations.filter((c) => c.last_message_role === "user");
  const polyDirect = conversations.filter((c) => c.poly_direct === 1);
  const base = filterMode === "pending" ? pending : filterMode === "poly" ? polyDirect : conversations;
  const matchesLocal = (c: ConversationListItem) =>
    (c.name ?? "").toLowerCase().includes(q) ||
    (c.codigo ?? "").includes(q) ||
    (c.last_message_preview ?? "").toLowerCase().includes(q) ||
    (qDigits.length >= 4 && (`${c.phone} ${c.alternate_jid ?? ""}`).includes(qDigits)) ||
    c.phone.toLowerCase().includes(q);
  const displayed = q.length < 2 ? base : base.filter((c) => matchesLocal(c) || (serverIds ?? []).includes(c.id));
  return (
    <aside className="flex min-h-0 w-full flex-col border-r border-stone-200 bg-white md:w-80">
      <div className="border-b border-stone-200 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-stone-900">Conversaciones</h2>
          <button
            type="button"
            onClick={() => { setNewChatOpen((v) => !v); setNewErr(""); }}
            className="rounded-md bg-stone-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-stone-700"
          >
            {newChatOpen ? "Cerrar" : "+ Nuevo chat"}
          </button>
        </div>
        {newChatOpen ? (
          <form onSubmit={submitNewChat} className="mt-2 space-y-2 rounded-md border border-stone-200 bg-stone-50 p-2.5 text-xs">
            <div className="font-semibold text-stone-800">Iniciar chat (+52 automático · texto libre)</div>
            <input
              type="tel"
              required
              value={newTel}
              onChange={(e) => setNewTel(e.target.value)}
              placeholder="Teléfono 10 dígitos (ej. 5512345678)"
              className="w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900 outline-none focus:border-stone-500"
            />
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Nombre (opcional)"
                className="w-full rounded border border-stone-300 bg-white px-2 py-1.5 text-xs text-stone-900 outline-none focus:border-stone-500"
              />
              <input
                type="text"
                value={newMotivo}
                onChange={(e) => setNewMotivo(e.target.value)}
                placeholder="Pedido / motivo"
                className="w-full rounded border border-stone-300 bg-white px-2 py-1.5 text-xs text-stone-900 outline-none focus:border-stone-500"
              />
            </div>
            <textarea
              required
              rows={3}
              value={newMsg}
              onChange={(e) => setNewMsg(e.target.value)}
              placeholder="Escribe el mensaje para el cliente…"
              className="w-full resize-y rounded border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900 outline-none focus:border-stone-500"
            />
            {newErr ? <div className="text-[11px] font-semibold text-rose-700">{newErr}</div> : null}
            <button
              type="submit"
              disabled={newBusy}
              className="w-full rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {newBusy ? "Enviando..." : "Enviar e iniciar chat"}
            </button>
          </form>
        ) : null}
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar nombre, teléfono o palabra…"
          aria-label="Buscar conversaciones"
          className="mt-2 w-full rounded-md border border-stone-300 px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-stone-500 focus:outline-none"
        />
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setFilterMode(filterMode === "pending" ? "all" : "pending")} className={`rounded-md border px-2 py-1 text-xs font-semibold ${filterMode === "pending" ? "border-amber-500 bg-amber-50 text-amber-800" : "border-stone-300 text-stone-700 hover:bg-stone-100"}`}>
            {filterMode === "pending" ? "Ver todos" : `Pendientes (${pending.length})`}
          </button>
          <button type="button" onClick={() => setFilterMode(filterMode === "poly" ? "all" : "poly")} className={`rounded-md border px-2 py-1 text-xs font-semibold ${filterMode === "poly" ? "border-indigo-500 bg-indigo-50 text-indigo-800" : "border-stone-300 text-stone-700 hover:bg-stone-100"}`}>
            Atención Poly ({polyDirect.length})
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {displayed.length === 0 ? (
          <div className="px-4 py-8 text-sm text-stone-500">
            {q.length >= 2 ? `No encontré «${query.trim()}».` : filterMode === "pending" ? "No hay conversaciones pendientes." : filterMode === "poly" ? "No hay chats apartados para Poly." : "Todavía no hay mensajes."}
          </div>
        ) : (
          displayed.map((conversation) => (
            <button
              key={conversation.id}
              type="button"
              onClick={() => onSelect(conversation.id)}
              className={`block w-full border-b border-stone-100 px-4 py-3 text-left transition ${
                selectedId === conversation.id
                  ? "bg-stone-100"
                  : "bg-white hover:bg-stone-50"
              }`}
            >
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="truncate text-sm font-semibold text-stone-900">
                  {nombreCliente(conversation)}
                </span>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    conversation.poly_direct === 1
                      ? "bg-indigo-100 text-indigo-700"
                      : conversation.mode === "AI"
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-amber-100 text-amber-700"
                  }`}
                >
                  {conversation.poly_direct === 1 ? "Poly" : conversation.mode === "AI" ? "Leti" : "Humano"}
                </span>
              </div>
              <div className="mb-1 text-xs text-stone-500">
                {relativeTime(conversation.last_message_at)}
                {numeroVisible(conversation) ? ` · ${numeroVisible(conversation)}` : ""}
                {conversation.last_message_role === "user" ? " · Espera respuesta" : ""}
              </div>
              {(() => {
                const etiqueta = etiquetaSaliente(conversation);
                return (
                  <p className="truncate text-sm text-stone-600">
                    {etiqueta ? (
                      <span className={`mr-1 font-semibold ${colorEtiqueta(etiqueta, conversation.last_message_role)}`}>
                        {etiqueta}:
                      </span>
                    ) : null}
                    {conversation.last_message_preview || conversation.phone}
                  </p>
                );
              })()}
            </button>
          ))
        )}
      </div>
    </aside>
  );
}
