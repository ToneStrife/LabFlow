import React from "react";
import { Pencil, Trash2 } from "lucide-react";
import { BoxLabel } from "@/components/antibodies/BoxSelect";
import FlagBadge from "@/components/antibodies/FlagBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { AbBox } from "@/lib/antibody-boxes";
import {
  AB_APPLICATIONS,
  abConjugate,
  abLabel,
  formatDilution,
  type AbProduct,
  type StockFlag,
} from "@/lib/antibodies";

interface Row {
  p: AbProduct;
  stock: { vialsLive: unknown[]; flags: StockFlag[] };
}

interface Props {
  rows: Row[];
  emptyText: string;
  canManage: boolean;
  showApplications: boolean;
  detectorOf: (p: AbProduct) => string | null;
  /** Cajas en las que hay viales de ese anticuerpo */
  boxesOf: (p: AbProduct) => AbBox[];
  selected: string[];
  onToggle: (id: string, checked: boolean) => void;
  onVials: (p: AbProduct) => void;
  onEdit: (p: AbProduct) => void;
  onDelete: (p: AbProduct) => void;
}

/** Lista de anticuerpos para pantallas estrechas: una tarjeta por anticuerpo. */
const AntibodyCards: React.FC<Props> = ({
  rows, emptyText, canManage, showApplications, detectorOf, boxesOf, selected, onToggle, onVials, onEdit, onDelete,
}) => {
  if (rows.length === 0) {
    return <p className="px-3 py-8 text-center text-sm text-muted-foreground">{emptyText}</p>;
  }
  return (
    <ul className="divide-y">
      {rows.map(({ p, stock }) => {
        const detector = detectorOf(p);
        const dilution = formatDilution(p.working_dilution);
        const details = [
          p.clone && `Clon ${p.clone}`,
          (p.reactivity ?? []).join(", "),
          detector && `Detector ${detector}`,
          dilution && dilution !== "—" && `Dilución ${dilution}`,
        ].filter(Boolean);
        const inBoxes = boxesOf(p);
        const where = [!inBoxes.length && p.box && `Caja ${p.box}`, [p.vendor_name, p.catalog_number].filter(Boolean).join(" ")].filter(Boolean);
        return (
          <li key={p.id} className="flex gap-3 p-3">
            <Checkbox
              className="mt-1"
              checked={selected.includes(p.id)}
              onCheckedChange={(c) => onToggle(p.id, c === true)}
              aria-label={`Seleccionar ${abLabel(p)}`}
            />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{p.marker}</span>
                {abConjugate(p) && <span className="text-sm text-muted-foreground">{abConjugate(p)}</span>}
              </div>
              {showApplications && (p.applications ?? []).length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {(p.applications ?? []).map((a) => (
                    <Badge key={a} variant="secondary" className="px-1 py-0 text-[10px] font-normal">
                      {AB_APPLICATIONS.find((x) => x.id === a)?.short ?? a}
                    </Badge>
                  ))}
                </div>
              )}
              {details.length > 0 && <p className="break-words text-xs text-muted-foreground">{details.join(" · ")}</p>}
              {inBoxes.length > 0 && (
                <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                  {inBoxes.map((b) => <BoxLabel key={b.id} box={b} />)}
                </p>
              )}
              {where.length > 0 && <p className="break-words text-xs text-muted-foreground">{where.join(" · ")}</p>}
              <div className="flex flex-wrap gap-1">
                {stock.flags.map((f) => <FlagBadge key={f} flag={f} />)}
              </div>
              <div className="flex items-center gap-1 pt-1">
                <Button variant="outline" className="h-10 flex-1" onClick={() => onVials(p)}>
                  Viales ({stock.vialsLive.length})
                </Button>
                {canManage && (
                  <>
                    <Button variant="ghost" size="icon" className="h-10 w-10" aria-label={`Editar ${abLabel(p)}`} onClick={() => onEdit(p)}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-10 w-10" aria-label={`Eliminar ${abLabel(p)}`} onClick={() => onDelete(p)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
};

export default AntibodyCards;
