import React from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSaveAbBox } from "@/hooks/use-antibody-boxes";
import { BOX_COLORS, findBoxByName, guessBoxColor, type AbBox } from "@/lib/antibody-boxes";
import { mobileDialogClass } from "@/lib/layout";
import { cn } from "@/lib/utils";

interface Props {
  /** Caja que se edita; sin ella se crea una nueva */
  box?: AbBox;
  boxes: AbBox[];
  /** Sede de la caja nueva */
  sedeId: string | null;
  onOpenChange: (open: boolean) => void;
  onSaved?: (box: AbBox) => void;
}

/** Crear o cambiar una caja: nombre y color. */
const BoxDialog: React.FC<Props> = ({ box, boxes, sedeId, onOpenChange, onSaved }) => {
  const save = useSaveAbBox();
  const [name, setName] = React.useState(box?.name ?? "");
  const [color, setColor] = React.useState<string | null>(box?.color ?? null);
  const [colorTouched, setColorTouched] = React.useState(!!box?.color);

  const sede = box ? box.sede_id : sedeId;
  const clash = findBoxByName(
    boxes.filter((b) => b.id !== box?.id && (b.sede_id ?? null) === (sede ?? null)),
    name,
  );
  const valid = name.trim().length > 0 && !clash;

  const onName = (v: string) => {
    setName(v);
    // «Caja amarilla» propone el amarillo mientras no se haya elegido color a mano
    if (!colorTouched) setColor(guessBoxColor(v));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!valid || save.isPending) return;
    save.mutate(
      { id: box?.id, data: { name, color, sede_id: sede } },
      { onSuccess: (saved) => (onSaved ? onSaved(saved) : onOpenChange(false)) },
    );
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className={cn(mobileDialogClass, "sm:max-w-md")}>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{box ? "Cambiar caja" : "Nueva caja"}</DialogTitle>
            <DialogDescription>
              El nombre y el color con los que se reconoce la caja de anticuerpos.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="ab-box-name">Nombre</Label>
            <Input
              id="ab-box-name"
              value={name}
              onChange={(e) => onName(e.target.value)}
              placeholder="Caja amarilla en uso, Caja 3…"
              autoFocus
              aria-invalid={!!clash}
            />
            {clash && <p className="text-sm text-destructive">Ya hay una caja con ese nombre en esta sede.</p>}
          </div>

          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">Color</legend>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={color === null}
                onClick={() => { setColor(null); setColorTouched(true); }}
                className={cn(
                  "h-9 rounded-md border px-2 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
                  color === null ? "border-primary ring-2 ring-primary/40" : "border-input",
                )}
              >
                Sin color
              </button>
              {BOX_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  title={c.label}
                  aria-label={c.label}
                  aria-pressed={color === c.id}
                  onClick={() => { setColor(c.id); setColorTouched(true); }}
                  className={cn(
                    "h-9 w-9 rounded-full border border-foreground/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                    c.dot,
                    color === c.id && "ring-2 ring-primary ring-offset-2 ring-offset-background",
                  )}
                />
              ))}
            </div>
          </fieldset>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button type="submit" disabled={!valid || save.isPending}>
              {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {box ? "Guardar" : "Crear caja"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default BoxDialog;
