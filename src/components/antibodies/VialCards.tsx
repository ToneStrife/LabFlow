import React from "react";
import { Trash2 } from "lucide-react";
import BoxSelect, { BoxLabel } from "@/components/antibodies/BoxSelect";
import FlagBadge from "@/components/antibodies/FlagBadge";
import ScanVialLabelButton from "@/components/antibodies/ScanVialLabelButton";
import VialInlineField from "@/components/antibodies/VialInlineField";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AbBox } from "@/lib/antibody-boxes";
import { daysToExpiry, fecha, VIAL_STATUS_LABEL, vialFlag, type AbVial, type VialStatus } from "@/lib/antibodies";

interface Props {
  vials: AbVial[];
  canManage: boolean;
  boxes: AbBox[];
  boxesAvailable: boolean;
  sedeId: string | null;
  onBox: (v: AbVial, boxId: string | null) => void;
  /** Corregir a mano el lote o la caducidad */
  onEdit: (v: AbVial, data: { lot?: string | null; expires_at?: string | null }, revert: () => void) => void;
  onScan: (v: AbVial, data: { lot: string | null; expiresAt: string | null }) => void;
  onStatus: (v: AbVial, status: VialStatus) => void;
  onDelete: (v: AbVial) => void;
}

/** Viales de un anticuerpo para pantallas estrechas: una tarjeta por vial. */
const VialCards: React.FC<Props> = ({ vials, canManage, boxes, boxesAvailable, sedeId, onBox, onEdit, onScan, onStatus, onDelete }) => {
  if (vials.length === 0) {
    return <p className="rounded-md border px-3 py-6 text-center text-sm text-muted-foreground">Sin viales registrados.</p>;
  }
  return (
    <ul className="divide-y rounded-md border">
      {vials.map((v) => {
        const flag = vialFlag(v);
        const dd = daysToExpiry(v.expires_at);
        const box = v.box_id ? boxes.find((b) => b.id === v.box_id) ?? null : null;
        const editBox = boxesAvailable && canManage;
        return (
          <li key={v.id} className="space-y-2 p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                {!canManage && <p className="break-words font-medium">Lote {v.lot ?? "—"}</p>}
                <p className="text-xs text-muted-foreground">
                  {!canManage && <>Caduca {fecha(v.expires_at)}{" · "}</>}
                  {dd !== null && dd < 0 && <span className="mr-1 text-destructive">Caducado ·</span>}
                  Recibido {fecha(v.received_at)}
                </p>
                {!editBox && box && <p className="mt-0.5 text-xs"><BoxLabel box={box} /></p>}
                {!box && v.location && <p className="break-words text-xs text-muted-foreground">{v.location}</p>}
              </div>
              {(flag === "caducado" || flag === "caduca_pronto") && <FlagBadge flag={flag} />}
            </div>
            {canManage && (
              <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
                <label className="space-y-1 text-xs text-muted-foreground">
                  Lote
                  <VialInlineField
                    value={v.lot}
                    onSave={(lot, revert) => onEdit(v, { lot }, revert)}
                    ariaLabel={`Lote del vial${v.lot ? ` ${v.lot}` : ""}`}
                    className="h-10 text-foreground"
                  />
                </label>
                <label className="space-y-1 text-xs text-muted-foreground">
                  Caducidad
                  <VialInlineField
                    type="date"
                    value={v.expires_at}
                    onSave={(expires_at, revert) => onEdit(v, { expires_at }, revert)}
                    ariaLabel={`Caducidad del vial${v.lot ? ` ${v.lot}` : ""}`}
                    className="h-10 text-foreground"
                  />
                </label>
              </div>
            )}
            {editBox && (
              <BoxSelect
                boxes={boxes}
                value={v.box_id ?? null}
                onChange={(id) => onBox(v, id)}
                sedeId={sedeId}
                canCreate
                className="h-10 w-full"
                ariaLabel={`Caja del vial${v.lot ? ` ${v.lot}` : ""}`}
              />
            )}
            {canManage ? (
              <div className="flex items-center gap-2">
                <Select value={v.status} onValueChange={(s) => onStatus(v, s as VialStatus)}>
                  <SelectTrigger className="h-10 flex-1" aria-label={`Estado del vial${v.lot ? ` ${v.lot}` : ""}`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(VIAL_STATUS_LABEL) as VialStatus[]).map((s) => (
                      <SelectItem key={s} value={s}>{VIAL_STATUS_LABEL[s]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <ScanVialLabelButton
                  size="icon"
                  label={`Leer lote y caducidad del vial${v.lot ? ` ${v.lot}` : ""}`}
                  onRead={(data) => onScan(v, data)}
                />
                <Button variant="ghost" size="icon" className="h-10 w-10" aria-label={`Eliminar vial${v.lot ? ` ${v.lot}` : ""}`} onClick={() => onDelete(v)}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              <p className="text-sm">{VIAL_STATUS_LABEL[v.status]}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
};

export default VialCards;
