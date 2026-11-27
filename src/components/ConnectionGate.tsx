"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ConnectionStatus,
  ConversationListItem,
  ConversationMode,
  ExportCategory,
  Message,
} from "@/lib/db";
import { ConversationList } from "./ConversationList";
import { ConversationPanel } from "./ConversationPanel";
import { EnviosCliente } from "./EnviosCliente";
import { DashboardHeader } from "./DashboardHeader";
import { ExportCenter } from "./ExportCenter";
import { QRScreen } from "./QRScreen";

interface ConnectionResponse {
  status: ConnectionStatus;
  qrPng: string | null;
  phone: string | null;
  updatedAt: number;
}

interface SettingsResponse {
  settings: {
    ai_paused: 0 | 1;
    updated_at: number;
  };
}

export function ConnectionGate() {
  const [connection, setConnection] = useState<ConnectionResponse>({
    status: "disconnected",
    qrPng: null,
    phone: null,
    updatedAt: 0,
  });
  const [conversations, setConversations] = useState<ConversationListItem[]>(
    [],
  );
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [aiPaused, setAiPaused] = useState(false);
  const selectedIdRef = useRef<number | null>(null);
  const messagesRef = useRef<Message[]>([]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const selectedConversation = useMemo(
    () =>
      conversations.find((conversation) => conversation.id === selectedId) ??
      null,
    [conversations, selectedId],
  );

  const refresh = useCallback(async () => {
    const statusRes = await fetch("/api/connection/status", {
      cache: "no-store",
    });
    const nextConnection = (await statusRes.json()) as ConnectionResponse;
    setConnection(nextConnection);

    const settingsRes = await fetch("/api/settings", {
      cache: "no-store",
    });
    const settingsJson = (await settingsRes.json()) as SettingsResponse;
    setAiPaused(settingsJson.settings.ai_paused === 1);

    const conversationsRes = await fetch("/api/conversations", {
      cache: "no-store",
    });
    const conversationsJson = (await conversationsRes.json()) as {
      conversations: ConversationListItem[];
    };
    setConversations(conversationsJson.conversations);

    if (nextConnection.status !== "connected") {
      setSelectedId(null);
      setMessages([]);
      return;
    }

    setSelectedId((current) => {
      if (
        current &&
        conversationsJson.conversations.some((item) => item.id === current)
      ) {
        return current;
      }

      return conversationsJson.conversations[0]?.id ?? null;
    });
  }, []);

  const loadMessages = useCallback(async (conversationId: number) => {
    const isInitialLoad =
      messagesRef.current.length === 0 || selectedIdRef.current !== conversationId;
    if (isInitialLoad) setLoadingMessages(true);

    try {
      const res = await fetch(`/api/messages/${conversationId}`, {
        cache: "no-store",
      });
      const json = (await res.json()) as { messages: Message[] };
      const current = messagesRef.current;
      const currentTail = current.at(-1);
      const nextTail = json.messages.at(-1);

      if (
        current.length !== json.messages.length ||
        (currentTail?.id ?? null) !== (nextTail?.id ?? null) ||
        (currentTail?.sender_label ?? null) !== (nextTail?.sender_label ?? null) ||
        (currentTail?.delivery_status ?? null) !== (nextTail?.delivery_status ?? null)
      ) {
        setMessages(json.messages);
      }
    } finally {
      if (isInitialLoad) setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 2000);

    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (!selectedId || connection.status !== "connected") return;

    void loadMessages(selectedId);
    const timer = setInterval(() => {
      void loadMessages(selectedId);
    }, 2000);

    return () => clearInterval(timer);
  }, [connection.status, loadMessages, selectedId]);

  async function changeMode(mode: ConversationMode) {
    if (!selectedId) return;

    const res = await fetch(`/api/mode/${selectedId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode }),
    });

    if (!res.ok) return;
    await refresh();
  }

  async function sendHuman(content: string) {
    if (!selectedId) return;

    const res = await fetch(`/api/messages/${selectedId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    });

    if (!res.ok) return;
    await loadMessages(selectedId);
    await refresh();
  }

  async function deleteSelected() {
    if (!selectedId) return;

    const res = await fetch(`/api/conversations/${selectedId}`, {
      method: "DELETE",
    });

    if (!res.ok) return;
    setSelectedId(null);
    setMessages([]);
    await refresh();
  }

  async function changeConversationContext(enabled: boolean, notes: string) {
    if (!selectedId) return;

    const res = await fetch(`/api/conversations/${selectedId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contextEnabled: enabled,
        contextNotes: notes,
      }),
    });

    if (!res.ok) return;
    await refresh();
  }

  async function changeExportCategory(
    conversationId: number,
    exportCategory: ExportCategory,
  ) {
    const res = await fetch(`/api/conversations/${conversationId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ exportCategory }),
    });
    if (res.ok) await refresh();
  }

  async function retryMessage(messageId: number) {
    const res = await fetch("/api/outbox/retry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId }),
    });
    if (res.ok && selectedId) await loadMessages(selectedId);
  }

  async function restartConnection(resetSession = false) {
    await fetch("/api/connection/restart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resetSession }),
    });
    await refresh();
  }

  async function changeAiPaused(paused: boolean) {
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aiPaused: paused }),
    });

    if (!res.ok) return;
    const json = (await res.json()) as SettingsResponse;
    setAiPaused(json.settings.ai_paused === 1);
  }

  async function reactivateAll() {
    const res = await fetch("/api/mode/reactivate-all", { method: "POST" });
    if (!res.ok) { window.alert("No se pudo activar la IA. Inténtalo de nuevo."); return; }
    const result = await res.json() as { reactivated: number };
    await refresh();
    window.alert(`IA activada. Se cambiaron ${result.reactivated} chats a IA. No se enviaron mensajes.`);
  }

  if (connection.status !== "connected") {
    return (
      <QRScreen
        status={connection.status}
        qrPng={connection.qrPng}
        onRetry={restartConnection}
        onResetSession={() => restartConnection(true)}
        dataTools={
          <ExportCenter
            conversations={conversations}
            buttonLabel="Exportar datos guardados"
            onCategoryChange={changeExportCategory}
          />
        }
      />
    );
  }

  return (
    <main className="flex h-screen flex-col overflow-hidden bg-stone-100">
      <DashboardHeader
        phone={connection.phone}
        aiPaused={aiPaused}
        onAiPausedChange={changeAiPaused}
        onReactivateAll={reactivateAll}
        onDisconnect={restartConnection}
        conversations={conversations}
        onCategoryChange={changeExportCategory}
      />
      {selectedId ? <details className="shrink-0 border-b border-stone-200 bg-white md:hidden"><summary className="cursor-pointer px-4 py-2 text-sm font-semibold text-stone-800">Envíos del cliente</summary><div className="max-h-80 overflow-y-auto"><EnviosCliente key={`mobile-${selectedId}`} conversationId={selectedId} /></div></details> : null}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <ConversationList
          conversations={conversations}
          selectedId={selectedId}
          onSelect={setSelectedId}
        />
        <ConversationPanel
          conversation={selectedConversation}
          messages={messages}
          loading={loadingMessages}
          aiPaused={aiPaused}
          onModeChange={changeMode}
          onSendHuman={sendHuman}
          onDelete={deleteSelected}
          onContextChange={changeConversationContext}
          onRetryMessage={retryMessage}
        />
        {selectedId ? <div className="hidden min-h-0 md:flex"><EnviosCliente key={selectedId} conversationId={selectedId} /></div> : null}
      </div>
    </main>
  );
}
