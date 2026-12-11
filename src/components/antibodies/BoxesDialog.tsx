import React from "react";
import { Pencil, PlusCircle, Trash2 } from "lucide-react";
import BoxDialog from "@/components/antibodies/BoxDialog";
import { BoxDot } from "@/components/antibodies/BoxSelect";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useDeleteAbBox } from "@/hooks/use-antibody-boxes";
import { boxesForSede, type AbBox } from "@/lib/antibody-boxes";
import type { AbVial } from "@/lib/antibodies";
import { mobileDialogClass } from "@/lib/layout";
import { cn } from "@/lib/utils";

interface Props {
  boxes: AbBox[];
  vials: AbVial[];
  sedeId: string | null;
  sedeName: string | null;
  canManage: boolean;
  onOpenChange: (open: boolean) => void;
}

const vialsText = (n: number) => (n === 0 ? "vacía" : n === 1 ? "1 vial" : `${n} viales`);

/** Las cajas de la sede: crear, renombrar, cambiar el color y eliminar. */
const BoxesDialog: React.FC<Props> = ({ boxes, vials, sedeId, sedeName, canManage, onOpenChange }) => {
  const del = useDeleteAbBox();
  // undefined: cerrado · null: nueva · caja: editar
  const [editing, setEditing] = React.useState<AbBox | null | undefined>(undefined);
  const list = boxesForSede(boxes, sedeId);
  const count = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const v of vials) if (v.box_id && v.status !== "empty") m.set(v.box_id, (m.get(v.box_id) ?? 0) + 1);
    return m;
  }, [vials]);

  const remove = (b: AbBox) => {
    const n = count.get(b.id) ?? 0;
    const aviso = n ? ` Tiene ${vialsText(n)}, que se quedarán sin caja.` : "";
    if (window.confirm(`¿Eliminar la caja «${b.name}»?${aviso}`)) del.mutate(b.id);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className={cn(mobileDialogClass, "sm:max-w-lg")}>
        <DialogHeader>
          <DialogTitle>Cajas de anticuerpos</DialogTitle>
          <DialogDescription>
            {sedeName ? `Cajas de ${sedeName} y de todo el laboratorio.` : "Cajas de todas las sedes."} Cada vial se guarda en una.
          </DialogDescription>
        </DialogHeader>

        {list.length === 0 ? (
          <p className="rounded-md border px-3 py-6 text-center text-sm text-muted-foreground">
            Aún no hay cajas. Crea la primera y podrás elegirla al añadir viales.
          </p>
        ) : (
          <ul className="divide-y rounded-md border">
            {list.map((b) => (
              <li key={b.id} className="flex items-center gap-2 p-2 pl-3">
                <BoxDot color={b.color} className="h-4 w-4" />
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium">{b.name}</p>
                  <p className="text-xs text-muted-foreground">{vialsText(count.get(b.id) ?? 0)}</p>
                </div>
                {canManage && (
                  <>
                    <Button variant="ghost" size="icon" className="h-10 w-10" aria-label={`Cambiar la caja ${b.name}`} onClick={() => setEditing(b)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-10 w-10" aria-label={`Eliminar la caja ${b.name}`} disabled={del.isPending} onClick={() => remove(b)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}

        {canManage && (
          <Button className="h-11 sm:h-10" onClick={() => setEditing(null)}>
            <PlusCircle className="mr-2 h-4 w-4" /> Nueva caja
          </Button>
        )}

        {editing !== undefined && (
          <BoxDialog
            box={editing ?? undefined}
            boxes={boxes}
            sedeId={sedeId}
            onOpenChange={(o) => !o && setEditing(undefined)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
};

export default BoxesDialog;
