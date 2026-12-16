/**
 * Lectura con IA para las funciones Edge (presupuestos, etiquetas de viales, fichas de producto).
 *
 * Proveedor principal: Claude, con la clave ANTHROPIC_API_KEY de los secretos de Supabase.
 * Respaldo: Gemini (GEMINI_API_KEY), que es lo que había antes. Si Claude falla, rechaza
 * la petición o no hay clave suya, se intenta con Gemini; así el cambio no deja a nadie
 * sin lectura mientras se comprueba la calidad con documentos reales.
 *
 * Las dos claves salen solo del entorno de la función: nunca van al navegador ni al repositorio.
 */
import Anthropic from "npm:@anthropic-ai/sdk@^1.21.0";
import { GoogleGenAI } from "npm:@google/genai@^1.28.0";

const CLAVE_CLAUDE = Deno.env.get("ANTHROPIC_API_KEY");
const CLAVE_GEMINI = Deno.env.get("GEMINI_API_KEY");

/** Se puede cambiar de modelo desde los secretos (ANTHROPIC_MODEL) sin volver a desplegar el código. */
const MODELO_CLAUDE = Deno.env.get("ANTHROPIC_MODEL")?.trim() || "claude-opus-5-5";
const MAX_TOKENS = 16000;
// Las funciones Edge tienen un tope de tiempo (unos 150 s): este es el máximo para TODO lo que haga
// Claude en una petición, continuaciones incluidas, de modo que siempre quede margen para el respaldo.
const PLAZO_CLAUDE_MS = 70_000;
const MINIMO_PARA_SEGUIR_MS = 5_000;
const CANDIDATOS_JSON_MAX = 20;
const BUSQUEDAS_WEB_MAX = 5;
const CONTINUACIONES_MAX = 3;
const ESPERA_ENTRE_REINTENTOS_MS = 1500;

export interface Adjunto {
  mimeType: string;
  /** Contenido en base64, sin saltos de línea. */
  data: string;
}

export interface PeticionDeLectura {
  /** Nombre de la función, para los registros. */
  etiqueta: string;
  prompt: string;
  adjuntos?: Adjunto[];
  /** Deja que el modelo busque en internet (fichas de producto). */
  buscarEnWeb?: boolean;
  /** Modelos de Gemini que se prueban, en orden, si Claude no responde. */
  modelosGemini: string[];
  /** Reintentos por modelo de Gemini ante errores pasajeros (429, 503). */
  reintentosGemini?: number;
}

export const hayProveedorDeIA = (): boolean => Boolean(CLAVE_CLAUDE || CLAVE_GEMINI);

export const AVISO_SIN_CLAVE =
  "No hay clave de IA configurada en el servidor. Un administrador debe añadir ANTHROPIC_API_KEY (o GEMINI_API_KEY) en los secretos de Supabase.";

type TipoDeImagen = "image/jpeg" | "image/png" | "image/gif" | "image/webp";
const TIPOS_DE_IMAGEN = new Set<string>(["image/jpeg", "image/png", "image/gif", "image/webp"]);

function bloqueDeAdjunto(adjunto: Adjunto): Anthropic.ContentBlockParam {
  if (adjunto.mimeType === "application/pdf") {
    return {
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: adjunto.data },
    };
  }
  if (!TIPOS_DE_IMAGEN.has(adjunto.mimeType)) {
    throw new Error(`Claude no admite archivos de tipo ${adjunto.mimeType}.`);
  }
  return {
    type: "image",
    source: { type: "base64", media_type: adjunto.mimeType as TipoDeImagen, data: adjunto.data },
  };
}

const textoDe = (mensaje: Anthropic.Message): string =>
  mensaje.content
    .filter((bloque): bloque is Anthropic.TextBlock => bloque.type === "text")
    .map((bloque) => bloque.text)
    .join("");

async function leerConClaude(peticion: PeticionDeLectura): Promise<string> {
  // Sin reintentos automáticos: si Claude no contesta dentro del plazo, toca el respaldo.
  const cliente = new Anthropic({ apiKey: CLAVE_CLAUDE, maxRetries: 0 });
  const limite = Date.now() + PLAZO_CLAUDE_MS;
  const mensajes: Anthropic.MessageParam[] = [
    {
      role: "user",
      // Los adjuntos van antes del texto: es como mejor los lee el modelo.
      content: [
        ...(peticion.adjuntos ?? []).map(bloqueDeAdjunto),
        { type: "text", text: peticion.prompt },
      ],
    },
  ];

  for (let vuelta = 0; vuelta <= CONTINUACIONES_MAX; vuelta++) {
    const restante = limite - Date.now();
    if (restante < MINIMO_PARA_SEGUIR_MS) break;
    const respuesta = await cliente.messages.create({
      model: MODELO_CLAUDE,
      max_tokens: MAX_TOKENS,
      output_config: { effort: "medium" },
      ...(peticion.buscarEnWeb
        ? { tools: [{ type: "web_search_20260318", name: "web_search", max_uses: BUSQUEDAS_WEB_MAX }] }
        : {}),
      messages: mensajes,
    }, { timeout: restante });

    if (respuesta.stop_reason === "refusal") {
      throw new Error("Claude rechazó la petición.");
    }
    if (respuesta.stop_reason === "max_tokens") {
      throw new Error("La respuesta de Claude quedó cortada por longitud.");
    }
    // Una búsqueda larga puede pausarse: se devuelve el turno tal cual para que continúe.
    if (respuesta.stop_reason === "pause_turn") {
      mensajes.push({ role: "assistant", content: respuesta.content });
      continue;
    }
    return textoDe(respuesta);
  }
  throw new Error("Claude no terminó a tiempo.");
}

const esperar = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

const esPasajero = (error: unknown): boolean => {
  const estado = (error as { status?: number })?.status;
  return estado === 503 || estado === 429;
};

async function leerConGemini(peticion: PeticionDeLectura): Promise<string> {
  const ia = new GoogleGenAI({ apiKey: CLAVE_GEMINI });
  const reintentos = peticion.reintentosGemini ?? 0;
  let ultimoError: unknown = null;

  for (const modelo of peticion.modelosGemini) {
    for (let intento = 0; intento <= reintentos; intento++) {
      try {
        const respuesta = await ia.models.generateContent({
          model: modelo,
          contents: [
            {
              role: "user",
              parts: [
                ...(peticion.adjuntos ?? []).map((adjunto) => ({
                  inlineData: { mimeType: adjunto.mimeType, data: adjunto.data },
                })),
                { text: peticion.prompt },
              ],
            },
          ],
          ...(peticion.buscarEnWeb ? { config: { tools: [{ googleSearch: {} }] } } : {}),
        });
        const texto = respuesta.text ?? "";
        if (texto.trim()) return texto;
        break;
      } catch (error) {
        ultimoError = error;
        console.error(`[${peticion.etiqueta}] Gemini ${modelo} falló (intento ${intento + 1}):`, error);
        if (!esPasajero(error) || intento === reintentos) break;
        await esperar(ESPERA_ENTRE_REINTENTOS_MS * (intento + 1));
      }
    }
  }
  throw ultimoError instanceof Error ? ultimoError : new Error("Gemini no devolvió respuesta.");
}

function registrarFalloDeClaude(etiqueta: string, error: unknown): void {
  if (error instanceof Anthropic.AuthenticationError) {
    console.error(`[${etiqueta}] Claude: la clave ANTHROPIC_API_KEY no es válida.`);
  } else if (error instanceof Anthropic.RateLimitError) {
    console.error(`[${etiqueta}] Claude: límite de peticiones o de saldo alcanzado.`);
  } else if (error instanceof Anthropic.APIError) {
    console.error(`[${etiqueta}] Claude: error ${error.status}: ${error.message}`);
  } else {
    console.error(`[${etiqueta}] Claude falló:`, error);
  }
}

/**
 * Devuelve el texto que responde la IA. Prueba con Claude y, si no puede, con Gemini.
 * Lanza un error si ningún proveedor configurado da una respuesta.
 */
export async function leerConIA(peticion: PeticionDeLectura): Promise<string> {
  let errorDeClaude: unknown = null;

  if (CLAVE_CLAUDE) {
    try {
      const texto = await leerConClaude(peticion);
      if (texto.trim()) return texto;
      errorDeClaude = new Error("Claude devolvió una respuesta vacía.");
    } catch (error) {
      errorDeClaude = error;
    }
    registrarFalloDeClaude(peticion.etiqueta, errorDeClaude);
  }

  if (CLAVE_GEMINI) return await leerConGemini(peticion);

  // El detalle del fallo ya está en los registros; a quien llama solo le llega un mensaje genérico.
  if (errorDeClaude) throw new Error("La IA no pudo leerlo ahora mismo. Inténtalo de nuevo en un momento.");
  throw new Error(AVISO_SIN_CLAVE);
}

const CIERRE: Record<string, string> = { "{": "}", "[": "]" };

function esJson(texto: string): boolean {
  try {
    JSON.parse(texto);
    return true;
  } catch {
    return false;
  }
}

/**
 * Saca el JSON de la respuesta: el bloque ```json si lo hay; si no, el primer tramo que
 * de verdad sea JSON válido (el modelo a veces escribe una frase antes o después, y esa
 * frase puede llevar corchetes o llaves propios). Si nada encaja, devuelve el texto desde
 * la primera llave o corchete para que el error de lectura lo dé quien llama.
 */
export function extraerJson(texto: string): string {
  const cercado = texto.match(/```json\s*([\s\S]*?)\s*```/);
  if (cercado) return cercado[1].trim();

  const inicios = [...texto.matchAll(/[{[]/g)].map((hallazgo) => hallazgo.index ?? 0);
  for (const inicio of inicios.slice(0, CANDIDATOS_JSON_MAX)) {
    const fin = texto.lastIndexOf(CIERRE[texto[inicio]]);
    if (fin <= inicio) continue;
    const tramo = texto.slice(inicio, fin + 1);
    if (esJson(tramo)) return tramo;
  }
  return (inicios.length > 0 ? texto.slice(inicios[0]) : texto).trim();
}
