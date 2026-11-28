import React from "react";
import { ChevronsUpDown, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLabHost } from "@/components/LabHostProvider";
import { useLabsCatalog } from "@/components/LabsCatalogProvider";
import { labUrl } from "@/lib/lab-host";

/**
 * Cambio entre laboratorios para quien pertenece a más de uno (p. ej. un
 * gestor de pedidos). Cada lab es una subweb distinta, así que cambiar es ir a
 * su dirección. Quien solo está en un lab no ve nada.
 */
const LabSwitcher: React.FC = () => {
  const { lab, nombre } = useLabHost();
  const { labs } = useLabsCatalog();

  if (labs.length < 2) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5" title="Cambiar de laboratorio">
          <span className="max-w-[9rem] truncate">{nombre}</span>
          <ChevronsUpDown className="h-3.5 w-3.5 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[12rem]">
        <DropdownMenuLabel>Mis laboratorios</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {labs.map((l) => (
          <DropdownMenuItem
            key={l.id}
            disabled={l.id === lab?.id}
            onSelect={() => {
              window.location.href = labUrl(l.slug);
            }}
          >
            <span className="flex-1 truncate">{l.name}</span>
            {l.id === lab?.id && <Check className="ml-2 h-4 w-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export default LabSwitcher;
