import { useEffect, useRef } from 'react';

/**
 * Vista previa de la foto de un congelador, rack o caja.
 *
 * - Si la persona acaba de elegir un archivo, se dibuja en un <canvas>
 *   recortado al centro. No pasa por ninguna URL ni por el atributo `src`: el
 *   archivo se queda en el navegador y no hay nada que reinterpretar como HTML.
 * - Si no, se muestra la imagen ya guardada, que viene de la base de datos.
 */
export function VistaPreviaImagen({
  file,
  url,
  alt,
  className,
}: {
  file: File | null;
  url: string | null;
  alt: string;
  className?: string;
}) {
  const lienzo = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!file) return;
    let cancelado = false;
    createImageBitmap(file)
      .then((imagen) => {
        const canvas = lienzo.current;
        const ctx = canvas?.getContext('2d');
        if (cancelado || !canvas || !ctx) {
          imagen.close();
          return;
        }
        const lado = 128;
        canvas.width = lado;
        canvas.height = lado;
        // Equivale a object-cover: llena el cuadrado y recorta lo que sobra.
        const escala = Math.max(lado / imagen.width, lado / imagen.height);
        const ancho = imagen.width * escala;
        const alto = imagen.height * escala;
        ctx.clearRect(0, 0, lado, lado);
        ctx.drawImage(imagen, (lado - ancho) / 2, (lado - alto) / 2, ancho, alto);
        imagen.close();
      })
      .catch(() => {
        // Formato que el navegador no sabe leer: se queda el recuadro vacío.
      });
    return () => {
      cancelado = true;
    };
  }, [file]);

  if (file) return <canvas ref={lienzo} role="img" aria-label={alt} className={className} />;
  if (url) return <img src={url} alt={alt} className={className} />;
  return null;
}
