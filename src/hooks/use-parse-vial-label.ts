import { useMutation } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { fileToBase64 } from "@/utils/file-base64";
import type { VialLabel } from "@/lib/vial-label";

const MAX_TOTAL_BYTES = 7 * 1024 * 1024;

/**
 * Lee con visión la etiqueta de un vial a partir de una o varias imágenes
 * (fotogramas del vial girando delante de la cámara).
 */
export const useParseVialLabel = () =>
  useMutation<VialLabel, Error, File[]>({
    mutationFn: async (files: File[]) => {
      const imgs = files.filter((f) => f.type.startsWith("image/"));
      if (imgs.length === 0) throw new Error("No hay ninguna imagen que leer.");
      if (imgs.reduce((n, f) => n + f.size, 0) > MAX_TOTAL_BYTES) {
        throw new Error("Las imágenes son demasiado grandes. Prueba otra vez más cerca de la etiqueta.");
      }
      const images = await Promise.all(
        imgs.map(async (f) => ({
          data: await fileToBase64(f),
          mimeType: f.type === "image/jpg" ? "image/jpeg" : f.type,
        }))
      );

      const { data, error } = await supabase.functions.invoke("parse-vial-label", {
        method: "POST",
        body: { images },
      });

      if (error) {
        let msg = error.message;
        const ctx = (error as { context?: unknown }).context;
        if (ctx instanceof Response) {
          try {
            const body = await ctx.clone().json();
            if (body?.error) msg = String(body.error);
          } catch {
            /* sin cuerpo legible */
          }
        }
        throw new Error(msg || "No se pudo leer la etiqueta.");
      }
      const result = data as { label?: VialLabel; error?: string };
      if (result?.error) throw new Error(result.error);
      if (!result?.label) throw new Error("Respuesta inválida del servidor.");
      return result.label;
    },
  });
