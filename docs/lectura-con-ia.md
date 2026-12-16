# Lectura con IA (presupuestos, etiquetas de viales y fichas de producto)

Tres funciones Edge leen documentos o buscan datos con un modelo de IA:

| Función | Qué hace |
|---|---|
| `parse-quote-pdf` | Saca las líneas de producto de un presupuesto (PDF o imagen). |
| `parse-vial-label` | Lee la etiqueta de un vial de anticuerpo (una foto o varios fotogramas). |
| `fetch-product-details` | Busca en internet la ficha de un producto por marca y referencia. |

Las tres pasan por `supabase/functions/_shared/lectura-ia.ts`, que prueba primero con
**Claude** y, si falla o no hay clave suya, con **Gemini** (lo que había antes). Lo que
devuelven a la web no cambia.

## Secretos

Se ponen en Supabase (**Project Settings → Edge Functions → Secrets**) o con la CLI.
Nunca en el repositorio, en un `.env` de la web ni en un chat.

| Secreto | Para qué | Obligatorio |
|---|---|---|
| `ANTHROPIC_API_KEY` | Clave de la API de Claude (se crea en la consola de Anthropic; se factura aparte del plan de equipo de claude.ai). | No, pero sin ella solo se usa Gemini. |
| `ANTHROPIC_MODEL` | Modelo de Claude. Por defecto `claude-opus-5-5`. | No. |
| `GEMINI_API_KEY` | Respaldo con Gemini. | No, pero sin ella no hay respaldo. |

Tiene que haber al menos una de las dos claves.

```powershell
supabase secrets set ANTHROPIC_API_KEY=<tu clave> --project-ref syuulozqwzveujlgppml
```

## Despliegue

```powershell
supabase functions deploy parse-quote-pdf fetch-product-details parse-vial-label --project-ref syuulozqwzveujlgppml
```

## Cómo saber qué proveedor respondió

Si Claude falla, la función lo apunta en sus registros (Supabase → Edge Functions → Logs)
con una línea que empieza por el nombre de la función y `Claude:`; la lectura sigue con
Gemini y la persona no nota nada. Si esas líneas se repiten, lo habitual es una clave mal
puesta o saldo agotado.

## Límites

- Tamaños: los mismos de siempre (5 MB por archivo; en viales, hasta 10 imágenes y 8 MB en total).
- La búsqueda de fichas usa la búsqueda web de Claude (hasta 5 búsquedas por consulta), que se cobra aparte de los tokens.
- Cuando Gemini deje de hacer falta como respaldo, basta con quitar `GEMINI_API_KEY`.
