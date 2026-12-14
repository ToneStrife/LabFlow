import React from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface Props {
  value: string | null;
  /**
   * Se llama al salir del campo (o con Intro) solo si el valor ha cambiado.
   * `revert` devuelve el campo al dato guardado: para cuando el guardado falla.
   */
  onSave: (value: string | null, revert: () => void) => void;
  type?: "text" | "date";
  ariaLabel: string;
  placeholder?: string;
  className?: string;
}

/** Un dato del vial (lote, caducidad) que se corrige a mano en la propia lista. */
const VialInlineField: React.FC<Props> = ({ value, onSave, type = "text", ariaLabel, placeholder, className }) => {
  const [draft, setDraft] = React.useState(value ?? "");
  const skipSave = React.useRef(false);

  // Si el dato cambia por fuera (escaneo, recarga), el campo lo refleja.
  React.useEffect(() => setDraft(value ?? ""), [value]);

  const commit = (e: React.FocusEvent<HTMLInputElement>) => {
    if (skipSave.current) {
      skipSave.current = false;
      return;
    }
    // Una fecha a medio escribir no borra la que había
    if (e.currentTarget.validity.badInput) {
      setDraft(value ?? "");
      return;
    }
    const next = draft.trim() || null;
    setDraft(next ?? "");
    if (next !== (value ?? null)) onSave(next, () => setDraft(value ?? ""));
  };

  return (
    <Input
      type={type}
      value={draft}
      aria-label={ariaLabel}
      placeholder={placeholder}
      className={cn("min-w-0", className)}
      data-vial-dirty={draft !== (value ?? "") || undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape" && draft !== (value ?? "")) {
          // Escape deshace lo escrito; la ventana no se cierra (ver onEscapeKeyDown del diálogo)
          skipSave.current = true;
          setDraft(value ?? "");
          e.currentTarget.blur();
        }
      }}
    />
  );
};

export default VialInlineField;
