import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { AVISO_SIN_CLAVE, extraerJson, hayProveedorDeIA, leerConIA } from "../_shared/lectura-ia.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// Respaldo si Claude no responde.
const MODELOS_GEMINI = ["gemini-2.5-flash", "gemini-2.0-flash"];
// Marca y referencia van dentro del texto que lee el modelo: se acotan y se les quitan saltos y comillas.
const MAX_LARGO_DE_CAMPO = 120;
const campoSeguro = (valor: unknown): string =>
  String(valor ?? "").replace(/[\p{Cc}"`]/gu, " ").replace(/\s+/g, " ").trim().slice(0, MAX_LARGO_DE_CAMPO);

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    if (!hayProveedorDeIA()) {
      return new Response(JSON.stringify({ error: AVISO_SIN_CLAVE }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    // Solo con sesión: cada llamada gasta cuota de IA.
    const authClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } }
    );
    const { data: { user }, error: authError } = await authClient.auth.getUser();
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "No autorizado" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const cuerpo = await req.json();
    const brand = campoSeguro(cuerpo?.brand);
    const catalogNumber = campoSeguro(cuerpo?.catalogNumber);

    if (!brand || !catalogNumber) {
      return new Response(JSON.stringify({
        error: "Marca y número de catálogo son obligatorios."
      }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    const prompt = `
      Please find the product details for a product from the brand "${brand}" with the catalog number "${catalogNumber}".
      Use the provided tools to search the web for the most accurate information.
      Respond with ONLY a JSON object (wrapped in \`\`\`json ... \`\`\`) that follows this exact structure:
      {
        "product_name": "string | 'Producto No Encontrado'", "catalog_number": "string", "unit_price": "number | null",
        "format": "string | null", "link": "string (URL) | null", "notes": "string | null", "brand": "string"
      }
      - product_name: The full name of the product. If not found, it MUST be 'Producto No Encontrado'.
      - catalog_number: The product's catalog number.
      - unit_price: The price per unit (as a number, without currency symbol). If not available, it MUST be null.
      - format: The format or packaging of the product. If not available, it MUST be null.
      - link: A direct URL to the product page. If not found, it MUST be null.
      - notes: Any important notes or key features. If the product is not found, it MUST be 'No se pudo encontrar el producto...'.
      - brand: The brand of the product.
      Do not include any other text or explanation outside of the JSON object.
    `;

    const responseText = await leerConIA({
      etiqueta: "fetch-product-details",
      prompt,
      buscarEnWeb: true,
      modelosGemini: MODELOS_GEMINI,
    });

    const details = JSON.parse(extraerJson(responseText));

    const normalizedDetails = {
        product_name: details.product_name || 'Producto No Encontrado',
        catalog_number: details.catalog_number || catalogNumber,
        unit_price: (typeof details.unit_price === 'number' && details.unit_price > 0) ? details.unit_price : null,
        format: details.format || null,
        link: details.link || null,
        notes: details.notes || null,
        brand: details.brand || brand,
    };

    return new Response(JSON.stringify(normalizedDetails), {
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  } catch (error: any) {
    // El detalle va al log; al cliente solo un mensaje genérico.
    console.error("Edge Function Error:", error);
    return new Response(JSON.stringify({
      error: 'No se pudo enriquecer el producto con IA.'
    }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }
});