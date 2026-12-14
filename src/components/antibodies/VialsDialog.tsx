import React from "react";
import { PackagePlus, Trash2 } from "lucide-react";
import BoxSelect from "@/components/antibodies/BoxSelect";
import FlagBadge from "@/components/antibodies/FlagBadge";
import ScanVialLabelButton from "@/components/antibodies/ScanVialLabelButton";
import VialCards from "@/components/antibodies/VialCards";
import VialInlineField from "@/components/antibodies/VialInlineField";
import { useSedeActiva } from "@/components/SedeContextProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDeleteAbVial, useSaveAbVial } from "@/hooks/use-antibodies";
import { boxesForSede, findBoxByName, type AbBox } from "@/lib/antibody-boxes";
import {
  abLabel,
  daysToExpiry,
  fecha,
  VIAL_STATUS_LABEL,
  vialFlag,
  type AbProduct,
  type AbVial,
  type VialStatus,
} from "@/lib/antibodies";
import { mobileDialogClass } from "@/lib/layout";
import { cn } from "@/lib/utils";

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="space-y-1">
    <Label className="text-xs">{label}</Label>
    {children}
  </div>
);

interface Props {
  product: AbProduct | null;
  vials: AbVial[];
  boxes: AbBox[];
  /** false si la base de datos aún no tiene cajas: se sigue con la ubicación en texto */
  boxesAvailable: boolean;
  onOpenChange: (o: boolean) => void;
  canManage: boolean;
}

type ScanData = { lot: string | null; expiresAt: string | null };

/** Los viales físicos de un anticuerpo: lote, caducidad, caja y estado. */
const VialsDialog: React.FC<Props> = ({ product, vials, boxes, boxesAvailable, onOpenChange, canManage }) => {
  const { sedeActiva } = useSedeActiva();
  const saveVial = useSaveAbVial();
  const delVial = useDeleteAbVial();
  const [form, setForm] = React.useState({
    lot: "", received_at: "", expires_at: "", location: "", box_id: null as string | null, status: "sealed" as VialStatus,
  });
  const today = new Date().toISOString().slice(0, 10);

  // La caja del vial nuevo solo se propone mientras no se haya elegido a mano
  const boxTouched = React.useRef(false);
  const habitualId = product ? findBoxByName(boxesForSede(boxes, sedeActiva), product.box)?.id ?? null : null;

  React.useEffect(() => {
    if (!product) return;
    boxTouched.current = false;
    setForm({ lot: "", received_at: today, expires_at: "", location: product.box ?? "", box_id: habitualId, status: "sealed" });
  }, [product?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Las cajas pueden llegar después de abrir: se propone la habitual sin tocar lo ya escrito.
  React.useEffect(() => {
    if (!boxTouched.current && habitualId) setForm((f) => (f.box_id ? f : { ...f, box_id: habitualId }));
  }, [habitualId]);

  if (!product) return null;
  const mine = vials.filter((v) => v.product_id === product.id);
  const boxOf = (v: AbVial) => (v.box_id ? boxes.find((b) => b.id === v.box_id) ?? null : null);

  const add = () =>
    saveVial.mutate({
      data: {
        product_id: product.id,
        sede_id: sedeActiva,
        lot: form.lot.trim() || null,
        received_at: form.received_at || null,
        expires_at: form.expires_at || null,
        status: form.status,
        ...(boxesAvailable ? { box_id: form.box_id } : { location: form.location.trim() || null }),
      },
    });

  const scanIntoVial = (v: AbVial, { lot, expiresAt }: ScanData) => {
    const leido = [lot && `lote ${lot}`, expiresAt && `caducidad ${fecha(expiresAt)}`].filter(Boolean).join(" y ");
    if (!leido || !window.confirm(`¿Guardar en este vial ${leido}?`)) return;
    saveVial.mutate({ id: v.id, data: { ...(lot ? { lot } : {}), ...(expiresAt ? { expires_at: expiresAt } : {}) } });
  };
  const removeVial = (v: AbVial) => {
    if (window.confirm(`¿Eliminar el vial${v.lot ? ` ${v.lot}` : ""} de ${abLabel(product)}?`)) delVial.mutate(v.id);
  };
  const editVial = (v: AbVial, data: { lot?: string | null; expires_at?: string | null }, revert: () => void) =>
    // mutateAsync: el onError por llamada de mutate() solo vale para la última
    void saveVial.mutateAsync({ id: v.id, data }).catch(revert);
  const moveVial = (v: AbVial, boxId: string | null) => saveVial.mutate({ id: v.id, data: { box_id: boxId } });
  const fillFromScan = ({ lot, expiresAt }: ScanData) =>
    setForm((f) => ({ ...f, lot: lot ?? f.lot, expires_at: expiresAt ?? f.expires_at }));

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(mobileDialogClass, "sm:max-w-3xl")}
        // Escape sobre un lote o caducidad a medio cambiar deshace el cambio, no cierra
        onEscapeKeyDown={(e) => {
          if ((e.target as HTMLElement | null)?.closest?.("[data-vial-dirty]")) e.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>Viales · {abLabel(product)}</DialogTitle>
          <DialogDescription>Lote, caducidad, caja y estado de cada vial físico. El lote y la caducidad se corrigen escribiendo encima.</DialogDescription>
        </DialogHeader>

        <div className="sm:hidden">
          <VialCards
            vials={mine}
            canManage={canManage}
            boxes={boxes}
            boxesAvailable={boxesAvailable}
            sedeId={sedeActiva}
            onBox={moveVial}
            onEdit={editVial}
            onScan={scanIntoVial}
            onStatus={(v, status) => saveVial.mutate({ id: v.id, data: { status } })}
            onDelete={removeVial}
          />
        </div>

        <div className="hidden overflow-x-auto rounded-md border sm:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Lote</TableHead><TableHead>Recibido</TableHead><TableHead>Caduca</TableHead>
                <TableHead>{boxesAvailable ? "Caja" : "Ubicación"}</TableHead><TableHead>Estado</TableHead><TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {mine.length === 0 && (
                <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">Sin viales registrados.</TableCell></TableRow>
              )}
              {mine.map((v) => {
                const flag = vialFlag(v);
                const dd = daysToExpiry(v.expires_at);
                return (
                  <TableRow key={v.id}>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        {canManage ? (
                          <VialInlineField
                            value={v.lot}
                            onSave={(lot, revert) => editVial(v, { lot }, revert)}
                            ariaLabel={`Lote del vial${v.lot ? ` ${v.lot}` : ""}`}
                            className="h-8 w-24"
                          />
                        ) : (
                          v.lot ?? "—"
                        )}
                        {canManage && (
                          <ScanVialLabelButton
                            size="icon"
                            label="Leer lote y caducidad de este vial"
                            onRead={(data) => scanIntoVial(v, data)}
                          />
                        )}
                      </div>
                    </TableCell>
                    <TableCell>{fecha(v.received_at)}</TableCell>
                    <TableCell>
                      {canManage ? (
                        <VialInlineField
                          type="date"
                          value={v.expires_at}
                          onSave={(expires_at, revert) => editVial(v, { expires_at }, revert)}
                          ariaLabel={`Caducidad del vial${v.lot ? ` ${v.lot}` : ""}`}
                          className="h-8 w-36"
                        />
                      ) : (
                        fecha(v.expires_at)
                      )}
                      {dd !== null && dd < 0 && <div className="mt-0.5 text-xs text-destructive">caducado</div>}
                    </TableCell>
                    <TableCell>
                      {boxesAvailable && canManage ? (
                        <BoxSelect
                          boxes={boxes}
                          value={v.box_id ?? null}
                          onChange={(id) => moveVial(v, id)}
                          sedeId={sedeActiva}
                          canCreate
                          className="h-8 w-40"
                          ariaLabel={`Caja del vial${v.lot ? ` ${v.lot}` : ""}`}
                        />
                      ) : (
                        boxOf(v)?.name ?? v.location ?? "—"
                      )}
                      {boxesAvailable && canManage && !v.box_id && v.location && (
                        <div className="mt-0.5 text-xs text-muted-foreground">{v.location}</div>
                      )}
                    </TableCell>
                    <TableCell>
                      {canManage ? (
                        <Select value={v.status} onValueChange={(s) => saveVial.mutate({ id: v.id, data: { status: s as VialStatus } })}>
                          <SelectTrigger className="h-8 w-36"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {(Object.keys(VIAL_STATUS_LABEL) as VialStatus[]).map((s) => (
                              <SelectItem key={s} value={s}>{VIAL_STATUS_LABEL[s]}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        VIAL_STATUS_LABEL[v.status]
                      )}
                      {(flag === "caducado" || flag === "caduca_pronto") && <div className="mt-1"><FlagBadge flag={flag} /></div>}
                    </TableCell>
                    <TableCell className="text-right">
                      {canManage && (
                        <Button variant="ghost" size="icon" aria-label="Eliminar vial" onClick={() => removeVial(v)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        {canManage && (
          <div className="grid gap-2 rounded-md border p-3 sm:grid-cols-2 md:grid-cols-5 [&>*]:min-w-0">
            <p className="text-sm font-medium sm:hidden">Añadir un vial</p>
            <div className="sm:hidden">
              <ScanVialLabelButton size="block" label="Escanear la etiqueta del vial" onRead={fillFromScan} />
            </div>
            <Field label="Lote">
              <div className="flex gap-1">
                <Input value={form.lot} onChange={(e) => setForm({ ...form, lot: e.target.value })} />
                <div className="hidden sm:block">
                  <ScanVialLabelButton size="icon" label="Leer lote y caducidad del vial" onRead={fillFromScan} />
                </div>
              </div>
            </Field>
            <Field label="Recibido"><Input type="date" value={form.received_at} onChange={(e) => setForm({ ...form, received_at: e.target.value })} /></Field>
            <Field label="Caducidad"><Input type="date" value={form.expires_at} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} /></Field>
            {boxesAvailable ? (
              <Field label="Caja">
                <BoxSelect
                  boxes={boxes}
                  value={form.box_id}
                  onChange={(id) => {
                    boxTouched.current = true;
                    setForm((f) => ({ ...f, box_id: id }));
                  }}
                  sedeId={sedeActiva}
                  canCreate
                  className="w-full"
                  ariaLabel="Caja del vial nuevo"
                />
              </Field>
            ) : (
              <Field label="Ubicación"><Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Nevera 2, caja 3" /></Field>
            )}
            <div className="flex items-end">
              <Button className="h-11 w-full sm:h-10" onClick={add} disabled={saveVial.isPending}>
                <PackagePlus className="mr-2 h-4 w-4" />Añadir vial
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default VialsDialog;
