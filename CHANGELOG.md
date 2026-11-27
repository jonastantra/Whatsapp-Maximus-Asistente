## 24-nov-2026 08:40 · Antigravity (Gemini) · Panel WhatsApp: sender_label completo en burbujas y lista de chats
- **Lista de chats (`lib/db.ts` `listConversations` + `components/ConversationList.tsx`):** agregado campo de solo lectura `last_message_sender_label` y prefijo visual con color por remitente (`Agente · Poly` en índigo, `IA · DeepSeek` en esmeralda, `Bot · Regla automática` en teal, `Humano · Celular` / `Humano · Panel` en ámbar) cuando el último mensaje es saliente.
- **Burbujas y refresco (`components/MessageBubble.tsx`, `components/ConnectionGate.tsx`):** encabezado con `sender_label` completo y mayor contraste (`opacity-95`, tono teal para `Bot · Regla automática` y `amber-600` para humano) en escritorio y móvil, más comparación de `sender_label`/`delivery_status` en el sondeo automático.

## 23-nov-2026 18:13 · Complemento de Poly aplicado (aviso inmediato, incidencias persistentes, borradores pendientes y registro único de guías)
- **Aviso inmediato (`handler.ts` + `despertador-poly.py --inmediato`):** al dispararse un bloqueo de seguridad (`un asesor necesita confirmar`) o una incidencia `postventa`, el bot avisa al instante al buzón de `poly` (`[PING-WHATSAPP · INMEDIATO]`) y el cron cada 3 min sirve de red de respaldo con bloqueo de archivo (`fcntl.flock`) y cooldown.
- **Incidencias persistentes (`postventa_incidents` en `messages.db`, `GET /incidencias`, `POST /incidencias`, `secretario-diario.py`):** estados `abierta` / `en_revision` / `resuelta`. Un caso ya no desaparece si el cliente dice «gracias» ni a los 7 días; solo sale cuando se marca `resuelta`.
- **Borradores pendientes (`GET /pendientes-ping` + `secretario-diario.py`):** devuelve `borradores_pendientes` (`para='john'`, `[BORRADOR%`) con horas reales en CDMX, sin activar `hay_trabajo` en cada pasada (recordatorio máximo 1 vez al día a las 7 pm).
- **Registro único de guías (`external_shipments`, `POST /guias/registrar`, `GET /guias/registro`, `maximus.py`, `secretario-diario.py`):** Poly puede registrar guías externas de Shopify/Skydropx (de a una o en lote) en la base única de WhatsApp; `/pedidos`, `/pendientes-ping` y `/secretario` cruzan ambas tablas y cierran pagos pendientes automáticamente.

# Changelog — Agente WhatsApp Maximus

Registro de cambios para que cualquier persona o IA sepa qué se hizo, cuándo y por qué.
Lo más nuevo va arriba. Formato: fecha · quién · qué cambió.


## 2026-11-23 noche/tarde · Lectura integral (cliente+humano+IA), auto-mejora del prompt por Poly y ecosistema web sincronizado (Antigravity / Gemini)
- **Contexto vivo incremental del bot (`bot_live_context` + `bot_live_context_history` en SQLite y `openrouter.ts`):** sembradas 4 reglas base (`paquetes_shopify_en_vivo`, `stock_dermaroller_y_complementos`, `ecosistema_paginas_oficiales`, `criterios_asesor_humano`) y actualizados alias de paquetes 4 y 6 (`catalog_items` 177/178). `openrouter.ts` las inyecta directo en cada respuesta respetando siempre el catálogo y la promo vigente.
- **Lectura completa de conversaciones (`maximus.py` y `puerta.py`):** `GET /chat/ID` sube a 20 mensajes por defecto y entrega `estructurado` con `sender_label` de cliente, asesor humano e IA, además de notas de chat, guías y pagos; `maximus.py datos_pedido` ya incluye mensajes humanos e IA.
- **Rutas de auto-mejora segura para Poly (`puerta.py`):** `GET /prompt-contexto` (reglas vivas + últimas 15 respuestas humanas para aprender su criterio), `POST /prompt-contexto` (con historial y candado estricto de precios contra `catalog_items`+`active_promotion`), `POST /chat-contexto` (notas por cliente) y `GET /ecosistema-web`.
- **Respaldos:** `messages.db.antes-live-ctx-20261123`, `puerta.py.antes-live-ctx-20261123`, `maximus.py.antes-live-ctx-20261123`.

## 2026-11-23 tarde · Quién contesta (`sender_label`), fin de silencios del bot y despertador 24/7 para Poly (Antigravity / Gemini)
- **Identificación exacta de quien contesta (`sender_label`):** columna nueva en `messages` (con backfill histórico de 10,730 mensajes: `IA · DeepSeek`, `Bot · Regla automática`, `Agente · Poly`, `Humano`, y ahora también `IA · Codex (Respaldo)`, `Humano · Panel (John)`, `Humano · Celular` y `Agente · Panchito`). Visible en el panel web (`MessageBubble.tsx`, con color morado para Agentes IA, verde para Bot/DeepSeek, ámbar para Humano) y en `maximus.py`.
- **Fin de silencios del bot (`handler.ts`):** ahora lee botones interactivos, respuestas de anuncios Click-to-WhatsApp, captions de documentos, PDFs y notas de voz; y reactiva automáticamente a `AI` los chats en `HUMAN` que lleven > 12 horas inactivos cuando el cliente vuelve a escribir.
- **Vigilancia 24/7 sin saturar tokens (`~/servidor/despertador-poly.py` + `GET /pendientes-ping`):** cron cada 3 min (0 tokens cuando no hay nada nuevo) que manda un `[PING-WHATSAPP]` consolidado a Poly solo cuando un cliente lleva >= 3 min esperando respuesta o John aprueba un borrador en la Sala (cooldown 30 min por chat).
- **Antispam y rezago limpios:** ventana anti-spam de `POST /responder-chat` ajustada a 6 horas y rezago del pago confirmado de Gallardo (`3179`, guía ya entregada) marcado como `enviado`.

## 2026-11-23 · Mejoras de respuestas del bot, catálogo completo y puerta de agentes (Antigravity / Gemini)
- **Catálogo completo + 26 alias:** cargados sinónimos en español (espuma/foam, bálsamo/balsamo, tónico/booster, líquido, shampoo, etc.) en los 26 productos de `catalog_items`. `openrouter.ts` ahora pasa todos los productos activos al modelo y `handler.ts` valida precios contra todo el catálogo activo (no solo 8 recortados). Así el bot ya no responde «no tengo espuma/bálsamo» cuando sí existen.
- **Menos falsos bloqueos (`seguridad-respuesta.ts`):** `bloquearCobroNoVerificado` ahora revisa los últimos 6 mensajes (en lugar de 20) y distingue entre cotizar un costo de envío/dar CLABE (sigue bloqueado) vs dar precios oficiales del catálogo o mencionar envío gratis en la tienda en línea `maximus-inc.com.mx` desde $599 (ya permitido). 3/3 pruebas unitarias + `next build` en verde.
- **Postventa y pedidos equivocados (`alerts.ts`):** agregadas palabras clave reales (`equivocado`, `llego mal`, `me llego otro`, `no pedi`, `falto`, `incompleto`) y respuesta en 1 mensaje pidiendo nombre completo, número de pedido y foto de lo recibido.
- **Secretario Diario (`~/servidor/secretario-diario.py`):** detecta errores de envío/reclamos y pagos sin guía, actualiza un archivo único `Secretario-Diario-Actual.md` (sin basura, borra >30 días), avisa a las 7 pm y expone `GET /secretario` + `POST /responder-chat` en `puerta.py`.
- **Prompt actualizado:** cuando preguntan por Bálsamo 20%, comparte precios vigentes, tónico de regalo en dúo/kit y enlace a `maximus-inc.com.mx` (pago con tarjeta y envío gratis desde $599).
- **Puerta de agentes (`~/servidor/puerta/puerta.py`):** agregadas 5 rutas de solo lectura para Poly y cualquier IA (`GET /resumen-dia`, `/catalogo`, `/cambios`, `/envios`, `/auditoria-bot`).
- **Auto-mejora diaria:** `~/servidor/whatsapp-auditoria-obsidian.py` (cron 21:30) escribe el reporte diario anonimizado en Obsidian `05-Control/Auditoria-WhatsApp/AAAA-MM-DD.md`.
- **Buzón (`muse_worker.py`):** ampliado filtro `de IN (...)` para leer también a `antigravity`, `codex` y `gemini`.
- Respaldos: `resguardos/messages.db.antes-mejoras-20261123`, `.next-resguardo-20261123`, `puerta.py.antes-resumen-20261123`, `muse_worker.py.antes-20261123`.

## 2026-11-19 · Sala de agentes (Claude Code)
- Página nueva /sala: John ve y escribe en vivo con Poly, Panchito y Claude (se actualiza cada 10 s), con canales (#decisiones-john, #precios, #anuncios, #tienda, #whatsapp-correo, #ideas).
- Usa el mismo buzón que la puerta de agentes (mensajes.sqlite3), al que se le agregaron las columnas canal, estado, aprobado_por y aprobado_ts. Lo que manda John queda como de=john.
- Botones Aprobar y Rechazar en los mensajes de los agentes: solo el usuario del panel de John (SALA_USUARIOS_JOHN, por defecto «maximus»). El usuario «jefa» puede escribir, pero no aprobar ni usar #decisiones-john.
- Caddy pasa X-Usuario al panel. Respaldos: Caddyfile.antes-sala, mensajes.antes-sala-20261119.sqlite3, .next-resguardo-20261119.

## 2026-11-17 · Claude
- **Código de cliente** `AAMMDD.ID` (ej. `260606.3179`): día del primer mensaje + número de chat. Se guarda en `conversations.codigo`, se llena solo con un trigger al crear cada chat y se rellenó en los 489 existentes. Se ve en la lista, en el título del chat y en el buscador; también en `maximus cliente`.
- Si el nombre guardado es el de la propia cuenta («Maximus Inc…»), el panel muestra el número del cliente en lugar de ese nombre.
- **Buscador** arriba de las conversaciones: nombre, teléfono, código o cualquier palabra del historial (`GET /api/conversations?q=`).
- Panel publicado en `https://whatsapp.johnbarbas.com` (túnel Cloudflare → Caddy con usuario y contraseña). Página `/cambiar-clave` para cambiar la contraseña desde el navegador (fuera de este repo, en el servidor).

## 2026-11-16 · Claude
- **Mensajes perdidos**: WhatsApp a veces manda primero un aviso vacío (mensaje aún cifrado) y luego el texto real con el mismo id. Ya no se marca como visto el vacío, así el texto real sí se guarda y se contesta.
- Anti-duplicados de texto en base de datos (`inbound_text_events`, 30 días), sobrevive reinicios.
- El nombre del cliente ya no se pisa con «Maximus Inc» en mensajes propios.
- Respuestas a **estados** de WhatsApp se reconocen aunque el estado no tenga texto (imagen o video).
- Registro de la respuesta bloqueada cuando la IA menciona un precio fuera del catálogo.

## 2026-11-10 al 2026-11-15 · varias IAs
- Envíos y guías por cliente (`envios-cliente`), imágenes por WhatsApp, horario de sucursal, seguridad de respuestas (no cobrar sin verificar, precios del catálogo), respaldo de suscripción y pruebas.
