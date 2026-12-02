import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { GoogleGenAI } from "npm:@google/genai@^1.28.0";

// Lee la etiqueta de un vial de anticuerpo (foto) y devuelve lo que trae impreso:
// marcador, clon, conjugado, proveedor, referencia, lote y caducidad.
// Acepta una foto o varios fotogramas del vial girando. Es solo una ayuda: el usuario
// revisa lote y caducidad antes de guardarlos.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
const MAX_IMAGENES = 10;
const MODELOS = ["gemini-3.8-flash", "gemini-2.5-flash", "gemini-flash-latest"];
const REINTENTOS_POR_MODELO = 2;
const ALLOWED_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const esTransitorio = (err: unknown) => {
  const status = (err as { status?: number })?.status;
  return status === 503 || status === 429;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

function limpio(value: unknown): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  return s.length > 0 && s.toLowerCase() !== "null" ? s : null;
}

function extractJsonString(text: string): string {
  const fenced = text.match(/```json\s*([\s\S]*?)\s*```/);
  if (fenced) return fenced[1].trim();
  const start = text.indexOf("{");
  return start === -1 ? text.trim() : text.slice(start).trim();
}

/** Fecha impresa -> YYYY-MM-DD. Si solo trae mes y año, se toma el último día del mes. */
function normalizarFecha(value: unknown): string | null {
  const s = limpio(value);
  if (!s) return null;
  const t = s.replace(/\s+/g, "");
  let y: number, m: number, d: number | null = null;
  let r: RegExpMatchArray | null;
  if ((r = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) {
    y = +r[1]; m = +r[2]; d = +r[3];
  } else if ((r = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) {
    // Las etiquetas europeas van día/mes/año.
    d = +r[1]; m = +r[2]; y = +r[3];
  } else if ((r = t.match(/^(\d{4})[-/.](\d{1,2})$/))) {
    y = +r[1]; m = +r[2];
  } else if ((r = t.match(/^(\d{1,2})[-/.](\d{4})$/))) {
    m = +r[1]; y = +r[2];
  } else {
    return null;
  }
  if (m < 1 || m > 12 || y < 2000 || y > 2100) return null;
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const dia = d ?? ultimo;
  if (dia < 1 || dia > ultimo) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    if (!GEMINI_API_KEY) {
      return json({ error: "GEMINI_API_KEY no está configurada en el servidor." }, 500);
    }

    const authClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } }
    );
    const { data: { user }, error: authError } = await authClient.auth.getUser();
    if (authError || !user) return json({ error: "Unauthorized: Invalid session" }, 401);

    const body = await req.json();
    // Varios fotogramas del mismo vial (se gira delante de la cámara) o una sola foto.
    type Imagen = { data: string; mimeType: string };
    const crudas: unknown[] = Array.isArray(body.images)
      ? body.images
      : typeof body.fileBase64 === "string"
        ? [{ data: body.fileBase64, mimeType: body.mimeType }]
        : [];
    const imagenes: Imagen[] = [];
    let total = 0;
    for (const c of crudas.slice(0, MAX_IMAGENES)) {
      const o = (c ?? {}) as Record<string, unknown>;
      const data = typeof o.data === "string" ? o.data : "";
      let mimeType = String(o.mimeType || "image/jpeg").toLowerCase().trim();
      if (mimeType === "image/jpg") mimeType = "image/jpeg";
      if (!data) continue;
      if (!ALLOWED_MIMES.has(mimeType)) {
        return json({ error: "Formato no soportado. Usa JPG, PNG o WEBP." }, 400);
      }
      const bytes = Math.floor((data.length * 3) / 4);
      if (bytes > MAX_FILE_BYTES) {
        return json({ error: "Una imagen supera el tamaño máximo permitido (5 MB)." }, 400);
      }
      total += bytes;
      imagenes.push({ data, mimeType });
    }
    if (imagenes.length === 0) return json({ error: "Falta la imagen." }, 400);
    if (total > MAX_TOTAL_BYTES) {
      return json({ error: "Las imágenes superan el tamaño máximo permitido (8 MB)." }, 400);
    }

    const prompt = `
${imagenes.length > 1
  ? `Las ${imagenes.length} imágenes son fotogramas del MISMO vial de anticuerpo o reactivo de laboratorio mientras se gira, así que la etiqueta (curva) se ve por partes y cada dato puede aparecer solo en algunos fotogramas. Combínalos: usa cada dato en el fotograma donde se lea con claridad.`
  : "La imagen es la etiqueta de un vial de anticuerpo o reactivo de laboratorio."}
Transcribe SOLO lo que se lea impreso; no deduzcas ni inventes nada. Si dos fotogramas dan valores distintos para el lote o la caducidad, elige el que se lea más nítido.

Responde SOLO con un objeto JSON con esta estructura exacta (null si el dato no aparece o no se lee con seguridad):
{
  "marker": null,
  "clone": null,
  "conjugate": null,
  "vendor": null,
  "catalogNumber": null,
  "lot": null,
  "expiresAt": null,
  "format": null
}

Reglas:
- marker: antígeno o diana (p. ej. "CD3", "CXCR3").
- clone: clon (p. ej. "UCHT1").
- conjugate: fluorocromo o conjugado (p. ej. "FITC", "PE-Cy7", "BV421", "Purified").
- vendor: marca o proveedor.
- catalogNumber: referencia de catálogo (etiquetas "Cat. No.", "Ref", "REF", "#").
- lot: número de lote (etiquetas "Lot", "LOT", "Batch").
- expiresAt: caducidad tal y como aparece impresa (etiquetas "Exp", "EXP", "Use by", icono de reloj de arena), por ejemplo "2027-05", "05/2027" o "2027-05-31".
- format: volumen, cantidad o número de tests (p. ej. "100 tests", "0.5 mL").
- Si hay varios valores posibles para un campo, usa el que esté claramente rotulado.
No incluyas texto fuera del JSON.
`;

    let lastError: unknown = null;
    let responseText = "";
    for (const model of MODELOS) {
      for (let intento = 0; intento <= REINTENTOS_POR_MODELO; intento++) {
        try {
          const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
          const response = await ai.models.generateContent({
            model,
            contents: [
              {
                role: "user",
                parts: [
                  ...imagenes.map((i) => ({ inlineData: { mimeType: i.mimeType, data: i.data } })),
                  { text: prompt },
                ],
              },
            ],
          });
          responseText = response.text ?? "";
          break;
        } catch (err) {
          lastError = err;
          console.error(`[parse-vial-label] Modelo ${model} falló (intento ${intento + 1}):`, err);
          if (!esTransitorio(err) || intento === REINTENTOS_POR_MODELO) break;
          await esperar(1500 * (intento + 1));
        }
      }
      if (responseText.trim()) break;
    }

    if (!responseText.trim()) {
      throw new Error(
        lastError instanceof Error ? lastError.message : "No se pudo leer la etiqueta."
      );
    }

    const raw = JSON.parse(extractJsonString(responseText)) as Record<string, unknown>;
    const expiresRaw = limpio(raw.expiresAt);

    return json({
      label: {
        marker: limpio(raw.marker),
        clone: limpio(raw.clone),
        conjugate: limpio(raw.conjugate),
        vendor: limpio(raw.vendor),
        catalogNumber: limpio(raw.catalogNumber),
        lot: limpio(raw.lot),
        expiresAt: normalizarFecha(raw.expiresAt),
        // Lo impreso, por si el formato no se pudo convertir y hay que enseñarlo.
        expiresRaw,
        format: limpio(raw.format),
      },
    });
  } catch (error: unknown) {
    console.error("parse-vial-label error:", error);
    return json({ error: error instanceof Error ? error.message : "Unexpected error" }, 500);
  }
});
