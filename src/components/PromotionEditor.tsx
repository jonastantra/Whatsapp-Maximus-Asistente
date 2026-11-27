"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

interface PromotionResponse {
  promotion: {
    content: string;
    enabled: 0 | 1;
  };
}

interface PromptResponse {
  prompt: string;
  isDefault: boolean;
  liveRules?: Array<{ clave: string; texto: string; autor: string; updated_at: number }>;
  recentChanges?: Array<{ id: number; tipo: string; clave: string | null; autor: string | null; motivo: string | null; created_at: number }>;
}

interface CatalogResponse {
  items: Array<{
    name: string;
    price: string;
    notes: string | null;
    active: 0 | 1;
  }>;
}

const defaultPromoText = `Promocion especial de remate de stock Kirkland liquido 5%.
Poco stock disponible, ultimas piezas. Caducidad: septiembre 2026.
Vigencia: solo hasta el 16 de mayo.
Precios:
- 1 mes: $199 MXN.
- 2 meses: $399 MXN.
- 3 meses: $499 MXN.
- 6 meses: $950 MXN.
- 2 cajas: $1,500 MXN.
Usala cuando pregunten por Kirkland, minoxidil liquido, promociones o remate.
Responde con urgencia real: es remate y hay poco stock.`;

export function PromotionEditor() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"prompt" | "precios" | "promo">("prompt");
  const [prompt, setPrompt] = useState("");
  const [isDefaultPrompt, setIsDefaultPrompt] = useState(true);
  const [liveRules, setLiveRules] = useState<NonNullable<PromptResponse["liveRules"]>>([]);
  const [recentChanges, setRecentChanges] = useState<NonNullable<PromptResponse["recentChanges"]>>([]);
  const [catalogText, setCatalogText] = useState("");
  const [content, setContent] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [savingCatalog, setSavingCatalog] = useState(false);
  const [savingPromo, setSavingPromo] = useState(false);
  const [saved, setSaved] = useState("");

  const load = useCallback(async () => {
    const [promotionRes, promptRes, catalogRes] = await Promise.all([
      fetch("/api/promotions", { cache: "no-store" }),
      fetch("/api/prompt", { cache: "no-store" }),
      fetch("/api/catalog", { cache: "no-store" }),
    ]);

    const promotionJson = (await promotionRes.json()) as PromotionResponse;
    const promptJson = (await promptRes.json()) as PromptResponse;
    const catalogJson = (await catalogRes.json()) as CatalogResponse;

    setContent(promotionJson.promotion.content);
    setEnabled(promotionJson.promotion.enabled === 1);
    setPrompt(promptJson.prompt);
    setIsDefaultPrompt(promptJson.isDefault);
    setLiveRules(promptJson.liveRules ?? []);
    setRecentChanges(promptJson.recentChanges ?? []);
    setCatalogText(
      catalogJson.items
        .map((item) =>
          [
            item.name,
            item.price,
            item.notes ?? "",
            item.active === 1 ? "activo" : "inactivo",
          ].join(" | "),
        )
        .join("\n"),
    );
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitPrompt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingPrompt(true);
    setSaved("");

    try {
      const res = await fetch("/api/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });

      if (!res.ok) return;
      const json = (await res.json()) as PromptResponse;
      setPrompt(json.prompt);
      setIsDefaultPrompt(json.isDefault);
      setLiveRules(json.liveRules ?? []);
      setRecentChanges(json.recentChanges ?? []);
      setSaved("Prompt guardado. Ya aplica en vivo.");
    } finally {
      setSavingPrompt(false);
    }
  }

  async function submitPromo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingPromo(true);
    setSaved("");

    try {
      const res = await fetch("/api/promotions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, enabled }),
      });
      const json = (await res.json()) as PromotionResponse;
      setContent(json.promotion.content);
      setEnabled(json.promotion.enabled === 1);
      setSaved("Promocion guardada. Ya aplica en vivo.");
    } finally {
      setSavingPromo(false);
    }
  }

  async function submitCatalog(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingCatalog(true);
    setSaved("");

    try {
      const res = await fetch("/api/catalog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: catalogText }),
      });

      if (!res.ok) return;
      const json = (await res.json()) as CatalogResponse;
      setCatalogText(
        json.items
          .map((item) =>
            [
              item.name,
              item.price,
              item.notes ?? "",
              item.active === 1 ? "activo" : "inactivo",
            ].join(" | "),
          )
          .join("\n"),
      );
      setSaved("Precios guardados. Ya aplican en vivo.");
    } finally {
      setSavingCatalog(false);
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="rounded-md border border-stone-900 bg-stone-900 px-3 py-2 text-sm font-semibold text-white hover:bg-stone-700"
      >
        Editar prompt
      </button>

      {open ? (
        <div className="absolute right-0 z-20 mt-2 max-h-[82vh] w-[min(94vw,760px)] overflow-y-auto rounded-lg border border-stone-200 bg-white p-4 text-left shadow-xl">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-stone-900">
                Editor en vivo del bot
              </h2>
              <p className="mt-1 text-xs text-stone-500">
                Prompt, precios y promocion se guardan en vivo.
              </p>
            </div>
            <span
              className={
                enabled
                  ? "rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800"
                  : "rounded-full bg-stone-100 px-2 py-1 text-xs font-semibold text-stone-600"
              }
            >
              {enabled ? "Promo activa" : "Sin promo activa"}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md border border-stone-300 px-2 py-1 text-xs font-semibold text-stone-600 hover:bg-stone-100"
            >
              Cerrar
            </button>
          </div>

          <div className="mb-3 flex gap-2">
            <button
              type="button"
              onClick={() => setTab("prompt")}
              className={
                tab === "prompt"
                  ? "rounded-md bg-stone-900 px-3 py-2 text-sm font-semibold text-white"
                  : "rounded-md border border-stone-300 px-3 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-100"
              }
            >
              Prompt
            </button>
            <button
              type="button"
              onClick={() => setTab("precios")}
              className={
                tab === "precios"
                  ? "rounded-md bg-stone-900 px-3 py-2 text-sm font-semibold text-white"
                  : "rounded-md border border-stone-300 px-3 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-100"
              }
            >
              Precios
            </button>
            <button
              type="button"
              onClick={() => setTab("promo")}
              className={
                tab === "promo"
                  ? "rounded-md bg-stone-900 px-3 py-2 text-sm font-semibold text-white"
                  : "rounded-md border border-stone-300 px-3 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-100"
              }
            >
              Promocion
            </button>
          </div>

          {tab === "prompt" ? (
            <form onSubmit={submitPrompt} className="space-y-3">
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <strong>Fuente única de verdad (Leti):</strong> este es el mismo prompt base que usa Leti y que ve/edita Poly por API. Abajo ves también las reglas vivas activas y quién editó cada cambio.
              </div>
              <textarea
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                rows={18}
                className="w-full resize-y rounded-md border border-stone-300 px-3 py-2 font-mono text-xs outline-none focus:border-stone-600"
              />
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-stone-500">{saved}</span>
                <button
                  type="submit"
                  disabled={savingPrompt || !prompt.trim()}
                  className="rounded-md bg-stone-900 px-4 py-2 text-sm font-semibold text-white hover:bg-stone-700 disabled:bg-stone-300"
                >
                  {savingPrompt ? "Guardando..." : "Guardar prompt"}
                </button>
              </div>

              {liveRules.length > 0 ? (
                <div className="mt-3 rounded-md border border-indigo-200 bg-indigo-50/60 p-3">
                  <div className="mb-1.5 text-xs font-bold text-indigo-900">
                    Reglas vivas inyectadas a Leti ({liveRules.length}) · editadas por Poly
                  </div>
                  <div className="max-h-40 space-y-2 overflow-y-auto text-xs text-stone-700">
                    {liveRules.map((r) => (
                      <div key={r.clave} className="rounded bg-white px-2.5 py-1.5 border border-indigo-100">
                        <div className="flex items-center justify-between gap-2 font-semibold text-indigo-950">
                          <span className="font-mono">{r.clave}</span>
                          <span className="text-[11px] font-normal text-stone-500">por {r.autor}</span>
                        </div>
                        <p className="mt-0.5 whitespace-pre-wrap text-[11.5px] text-stone-700">{r.texto}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {recentChanges.length > 0 ? (
                <div className="mt-2 rounded-md border border-stone-200 bg-stone-50 p-2.5">
                  <div className="mb-1 text-xs font-bold text-stone-700">Últimos cambios al prompt</div>
                  <ul className="space-y-1 text-[11px] text-stone-600">
                    {recentChanges.slice(0, 6).map((ch) => (
                      <li key={ch.id}>
                        <strong>{ch.autor || "equipo"}</strong> · {ch.tipo}{ch.clave ? ` (${ch.clave})` : ""}: {ch.motivo || "sin motivo"} ·{" "}
                        {new Date(ch.created_at * 1000).toLocaleString("es-MX", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </form>
          ) : tab === "precios" ? (
            <form onSubmit={submitCatalog} className="space-y-3">
              <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                Formato: Producto | Precio | Notas | activo/inactivo. El bot solo
                manda al LLM los precios relacionados con la pregunta.
              </div>
              <textarea
                value={catalogText}
                onChange={(event) => setCatalogText(event.target.value)}
                rows={18}
                className="w-full resize-y rounded-md border border-stone-300 px-3 py-2 font-mono text-xs outline-none focus:border-stone-600"
              />
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-stone-500">{saved}</span>
                <button
                  type="submit"
                  disabled={savingCatalog || !catalogText.trim()}
                  className="rounded-md bg-stone-900 px-4 py-2 text-sm font-semibold text-white hover:bg-stone-700 disabled:bg-stone-300"
                >
                  {savingCatalog ? "Guardando..." : "Guardar precios"}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={submitPromo} className="space-y-3">
              <label className="flex items-center gap-2 text-sm font-medium text-stone-700">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(event) => setEnabled(event.target.checked)}
                  className="h-4 w-4"
                />
                Activar promocion
              </label>

              <textarea
                value={content}
                onChange={(event) => setContent(event.target.value)}
                rows={13}
                placeholder={defaultPromoText}
                className="w-full resize-y rounded-md border border-stone-300 px-3 py-2 text-sm outline-none focus:border-stone-600"
              />

              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setContent(defaultPromoText);
                    setEnabled(true);
                  }}
                  className="rounded-md border border-stone-300 px-3 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-100"
                >
                  Usar promo Kirkland
                </button>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-stone-500">{saved}</span>
                  <button
                    type="submit"
                    disabled={savingPromo}
                    className="rounded-md bg-stone-900 px-4 py-2 text-sm font-semibold text-white hover:bg-stone-700 disabled:bg-stone-300"
                  >
                    {savingPromo ? "Guardando..." : "Guardar promo"}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      ) : null}
    </div>
  );
}
