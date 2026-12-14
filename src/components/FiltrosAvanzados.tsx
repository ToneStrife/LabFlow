import { SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { EstadoFiltrosAvanzados } from "@/hooks/use-filtros-avanzados";
import { TODOS, type CampoFecha, type OpcionFiltro } from "@/lib/filtros-solicitud";

const claseEtiqueta = "text-xs font-medium uppercase tracking-wide text-muted-foreground";

type Props = {
  estado: EstadoFiltrosAvanzados;
  /** Prefijo de los id, para que no choquen entre pantallas */
  idBase: string;
};

/** Botón «Filtros» con el contador y, si hay alguno puesto, «Limpiar». */
export function BotonFiltros({ estado, idBase }: Props) {
  const { activos, panelAbierto } = estado;
  return (
    <div className="ml-auto flex shrink-0 items-center gap-1.5">
      {activos > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 px-2 text-xs text-muted-foreground"
          onClick={estado.limpiar}
        >
          <X className="mr-1 h-3.5 w-3.5" /> Limpiar
        </Button>
      )}
      <Button
        type="button"
        variant={panelAbierto || activos > 0 ? "secondary" : "outline"}
        size="sm"
        className="h-8"
        aria-expanded={panelAbierto}
        aria-controls={`${idBase}-panel-filtros`}
        onClick={estado.alternarPanel}
      >
        <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" />
        Filtros
        {activos > 0 && (
          <span className="ml-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-[10px] text-primary-foreground">
            {activos}
            <span className="sr-only"> activos</span>
          </span>
        )}
      </Button>
    </div>
  );
}

type SelectorProps = {
  id: string;
  etiqueta: string;
  valor: string;
  opciones: OpcionFiltro[];
  onCambio: (valor: string) => void;
};

function Selector({ id, etiqueta, valor, opciones, onCambio }: SelectorProps) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className={claseEtiqueta}>
        {etiqueta}
      </Label>
      <Select value={valor} onValueChange={onCambio}>
        <SelectTrigger id={id} className="h-10">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={TODOS}>{opciones.length === 0 ? "Ninguno disponible" : "Todos"}</SelectItem>
          {opciones.map((opcion) => (
            <SelectItem key={opcion.id} value={opcion.id}>
              {opcion.nombre}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

type PanelProps = Props & {
  /** Cómo se llama la fecha de cada fila: «Del documento», «Del evento»… */
  etiquetaFechaPropia: string;
};

export function PanelFiltros({ estado, idBase, etiquetaFechaPropia }: PanelProps) {
  const { filtros, opciones, cambiar, panelAbierto } = estado;
  if (!panelAbierto) return null;

  return (
    <div
      id={`${idBase}-panel-filtros`}
      role="group"
      aria-label="Filtros avanzados"
      className="grid gap-3 border-t pt-3 sm:grid-cols-2 lg:grid-cols-4"
    >
      <Selector
        id={`${idBase}-proveedor`}
        etiqueta="Proveedor"
        valor={filtros.proveedorId}
        opciones={opciones.proveedores}
        onCambio={(proveedorId) => cambiar({ proveedorId })}
      />
      <Selector
        id={`${idBase}-solicitante`}
        etiqueta="Solicitante"
        valor={filtros.solicitanteId}
        opciones={opciones.solicitantes}
        onCambio={(solicitanteId) => cambiar({ solicitanteId })}
      />
      <Selector
        id={`${idBase}-proyecto`}
        etiqueta="Código de proyecto"
        valor={filtros.proyectoId}
        opciones={opciones.proyectos}
        onCambio={(proyectoId) => cambiar({ proyectoId })}
      />
      <Selector
        id={`${idBase}-direccion`}
        etiqueta="Dirección de entrega"
        valor={filtros.direccionId}
        opciones={opciones.direcciones}
        onCambio={(direccionId) => cambiar({ direccionId })}
      />

      <div className="space-y-1.5">
        <Label htmlFor={`${idBase}-campo-fecha`} className={claseEtiqueta}>
          Fecha
        </Label>
        <Select
          value={filtros.campoFecha}
          onValueChange={(campoFecha) => cambiar({ campoFecha: campoFecha as CampoFecha })}
        >
          <SelectTrigger id={`${idBase}-campo-fecha`} className="h-10">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="propia">{etiquetaFechaPropia}</SelectItem>
            <SelectItem value="pedido">De pedido</SelectItem>
            <SelectItem value="llegada">De llegada</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idBase}-desde`} className={claseEtiqueta}>
          Desde
        </Label>
        <Input
          id={`${idBase}-desde`}
          type="date"
          value={filtros.desde}
          max={filtros.hasta || undefined}
          onChange={(e) => cambiar({ desde: e.target.value })}
          className="h-10"
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idBase}-hasta`} className={claseEtiqueta}>
          Hasta
        </Label>
        <Input
          id={`${idBase}-hasta`}
          type="date"
          value={filtros.hasta}
          min={filtros.desde || undefined}
          onChange={(e) => cambiar({ hasta: e.target.value })}
          className="h-10"
        />
      </div>
    </div>
  );
}
