import React from "react";
import { Plus } from "lucide-react";
import BoxDialog from "@/components/antibodies/BoxDialog";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { boxDotClass, boxesForSede, type AbBox } from "@/lib/antibody-boxes";
import { cn } from "@/lib/utils";

const NONE = "__none__";
const NEW = "__new__";

export const BoxDot = ({ color, className }: { color: string | null | undefined; className?: string }) => (
  <span
    aria-hidden
    className={cn("inline-block h-3 w-3 shrink-0 rounded-full border border-foreground/40", boxDotClass(color), className)}
  />
);

/** Nombre de una caja con su punto de color. */
export const BoxLabel = ({ box }: { box: AbBox }) => (
  <span className="inline-flex min-w-0 items-center gap-1.5">
    <BoxDot color={box.color} />
    <span className="truncate">{box.name}</span>
  </span>
);

interface Props {
  boxes: AbBox[];
  value: string | null;
  onChange: (boxId: string | null) => void;
  /** Sede en la que se trabaja: filtra las cajas y es la de las que se crean aquí */
  sedeId: string | null;
  canCreate: boolean;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

/** Elegir la caja de una lista, o crear una nueva sin salir del formulario. */
const BoxSelect: React.FC<Props> = ({ boxes, value, onChange, sedeId, canCreate, disabled, className, ariaLabel = "Caja" }) => {
  const [creating, setCreating] = React.useState(false);
  const options = boxesForSede(boxes, sedeId);
  // Una caja de otra sede ya asignada se sigue mostrando, aunque no se ofrezca.
  const current = value ? boxes.find((b) => b.id === value) ?? null : null;
  const shown = current && !options.some((b) => b.id === current.id) ? [current, ...options] : options;

  return (
    <>
      <Select
        value={value ?? NONE}
        disabled={disabled}
        onValueChange={(v) => {
          // Se abre cuando el desplegable ya se ha cerrado: dos capas de Radix a la vez
          // pueden dejar la página sin responder a los clics.
          if (v === NEW) window.setTimeout(() => setCreating(true), 0);
          else onChange(v === NONE ? null : v);
        }}
      >
        <SelectTrigger className={cn("min-w-0", className)} aria-label={ariaLabel}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>Sin caja</SelectItem>
          {value && !current && <SelectItem value={value}>Caja no disponible</SelectItem>}
          {shown.map((b) => (
            <SelectItem key={b.id} value={b.id}>
              <BoxLabel box={b} />
            </SelectItem>
          ))}
          {canCreate && (
            <>
              <SelectSeparator />
              <SelectItem value={NEW}>
                <span className="inline-flex items-center gap-1.5">
                  <Plus className="h-3.5 w-3.5" aria-hidden /> Nueva caja…
                </span>
              </SelectItem>
            </>
          )}
        </SelectContent>
      </Select>
      {creating && (
        <BoxDialog
          boxes={boxes}
          sedeId={sedeId}
          onOpenChange={(o) => !o && setCreating(false)}
          onSaved={(b) => {
            setCreating(false);
            onChange(b.id);
          }}
        />
      )}
    </>
  );
};

export default BoxSelect;
