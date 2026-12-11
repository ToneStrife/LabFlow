import { Badge } from "@/components/ui/badge";
import { STOCK_FLAG_LABEL, type StockFlag } from "@/lib/antibodies";

const FLAG_CLASS: Record<StockFlag, string> = {
  sin_vial: "border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  agotado: "border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200",
  caducado: "border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200",
  por_acabarse: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200",
  caduca_pronto: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200",
  ok: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
};

const FlagBadge = ({ flag }: { flag: StockFlag }) => (
  <Badge variant="outline" className={FLAG_CLASS[flag]}>
    {STOCK_FLAG_LABEL[flag]}
  </Badge>
);

export default FlagBadge;
