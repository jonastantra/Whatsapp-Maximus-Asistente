// Para pedidos con envío, la IA no verifica por sí misma la tarifa ni la autorización de pago.
export function bloquearCobroNoVerificado(response: string, history: {role:string;content:string}[]): boolean {
  const shipping = /env[ií]o|enviar|mandar(?:lo|me)?|paqueter[ií]a|c[oó]digo postal|\bcp\b/i.test(
    history.slice(-6).map(m => m.content).join(' '),
  );
  if (!shipping) return false;
  const envioGratisPaquete = /env[ií]o\s+gratis/i.test(response) && /(?:1,?099|1,?299|4\s*b[aá]lsamos|6\s*b[aá]lsamos)/i.test(response + " " + history.slice(-6).map(m => m.content).join(" "));
  const payment = /\bclabe\b|\bbbva\b|\bcuenta bancaria\b|\bdatos (?:del |de )?pago\b|\btarjeta para\b/i.test(response);
  if (payment && !envioGratisPaquete) return true;

  // Permite mencionar envío gratis oficial de la tienda en línea (ej. "envío gratis desde $599") sin cotizar paquetería ni cobrar.
  const sinEnvioGratisTienda = response.replace(
    /env[ií]o\s+gratis[^.\n]{0,60}/gi,
    '',
  );

  // Bloquea solo si cotiza un costo de envío o un total sumado sin confirmación humana.
  const cotizaEnvioOTotal =
    /(?:env[ií]o|paqueter[ií]a)[^.\n]{0,25}(?:\$\s*\d|\d[\d,.]*\s*(?:pesos|mxn)\b)/i.test(sinEnvioGratisTienda) ||
    /(?:\$\s*\d|\d[\d,.]*\s*(?:pesos|mxn)\b)[^.\n]{0,20}(?:de\s+env[ií]o|env[ií]o|paqueter[ií]a)/i.test(sinEnvioGratisTienda) ||
    /\btotal\b[^.\n]{0,25}(?:\$\s*\d|\d[\d,.]*\s*(?:pesos|mxn)\b)/i.test(sinEnvioGratisTienda) ||
    /(?:\$\s*\d|\d[\d,.]*\s*(?:pesos|mxn)\b)[^.\n]{0,20}\btotal\b/i.test(sinEnvioGratisTienda);

  return cotizaEnvioOTotal;
}

export function promocionVigente(content: string, enabled: boolean, fecha: string): boolean {
  const expiry = content.match(/\[vigente-hasta:(\d{4}-\d{2}-\d{2})\]/i)?.[1];
  return enabled && !!content.trim() && (!expiry || fecha <= expiry);
}

function importes(text: string): string[] {
  return [...text.matchAll(/\$\s*([\d,]+(?:\.\d{1,2})?)|\b([\d,]+(?:\.\d{1,2})?)\s*(?:pesos|mxn)\b|(?:cuesta|precio|total)\s*(?:de|es|en|:)?\s*([\d,]+(?:\.\d{1,2})?)/gi)]
    .map(m => String(Number((m[1] || m[2] || m[3]).replace(/,/g, ""))));
}

export function precioNoRegistrado(response: string, fuentes: string[]): boolean {
  const allowed = new Set(fuentes.flatMap(importes));
  return importes(response).some(amount => !allowed.has(amount));
}
