"use client";

import type { DeliveryStatus, MessageRole } from "@/lib/db";

interface MessageBubbleProps {
  messageId: number;
  hasImage?: boolean;
  role: MessageRole;
  senderLabel?: string | null;
  content: string;
  createdAt: number;
  deliveryStatus?: DeliveryStatus | null;
  deliveryError?: string | null;
  onRetry?: () => Promise<void>;
}

function formatTime(timestamp: number): string {
  return new Intl.DateTimeFormat("es-MX", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp * 1000));
}

export function MessageBubble({
  messageId,
  hasImage,
  role,
  senderLabel,
  content,
  createdAt,
  deliveryStatus,
  deliveryError,
  onRetry,
}: MessageBubbleProps) {
  const isUser = role === "user";
  const label =
    role === "user"
      ? "Cliente"
      : (senderLabel?.trim() === "IA · DeepSeek" ? "Leti" : senderLabel?.trim()) || (role === "assistant" ? "Leti" : "Humano");
  const isAgent = !!senderLabel && senderLabel.startsWith("Agente");
  const isBotRule = !!senderLabel && senderLabel.startsWith("Bot");
  const tone =
    role === "user"
      ? "border border-stone-200 bg-white text-stone-900"
      : isAgent
        ? "bg-indigo-600 text-white"
        : isBotRule
          ? "bg-teal-700 text-white"
          : role === "assistant"
            ? "bg-emerald-600 text-white"
            : "bg-amber-600 text-white";

  return (
    <div className={`flex ${isUser ? "justify-start" : "justify-end"}`}>
      <div className={`max-w-[78%] rounded-lg px-3 py-2 shadow-sm ${tone}`}>
        <div className="mb-1 flex items-center justify-between gap-2 text-xs font-semibold opacity-95">
          <span className="truncate">{label}</span>
          <span className="shrink-0 text-[11px] font-normal opacity-80">{formatTime(createdAt)}</span>
        </div>
        {hasImage ? (
          <a href={`/api/imagenes/${messageId}`} target="_blank" rel="noreferrer" aria-label="Abrir imagen en tamaño completo">
            {/* Imagen privada servida por el panel, sin servicio externo de optimización. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/imagenes/${messageId}`} alt="Imagen de la conversación" loading="lazy" className="mb-2 max-h-72 max-w-full rounded-md object-contain" />
          </a>
        ) : null}
        {(!hasImage || !/^\[Imagen (?:recibida sin texto|enviada)\]$/.test(content)) && (
          <p className="whitespace-pre-wrap break-words text-sm leading-5">{content}</p>
        )}
        {deliveryStatus && role !== "user" ? (
          <div className="mt-1 text-[11px] opacity-85">
            {deliveryStatus === "pending" || deliveryStatus === "sending"
              ? "Pendiente de confirmación"
              : deliveryStatus === "sent"
                ? "Enviado"
                : "No confirmado"}
            {deliveryStatus === "failed" && onRetry ? (
              <button
                type="button"
                title={deliveryError || "No se pudo confirmar el envío"}
                onClick={() => void onRetry()}
                className="ml-2 underline"
              >
                Reintentar
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
