import { AlertCircle, CheckCircle2, MinusCircle, XCircle } from "lucide-react";
import type { ReadinessCheckState } from "@/lib/supabase/health";
import { cn } from "@/lib/utils";

const STATE_CONFIG: Record<
  ReadinessCheckState,
  {
    label: string;
    className: string;
    Icon: typeof CheckCircle2;
  }
> = {
  ok: {
    label: "OK",
    className:
      "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300",
    Icon: CheckCircle2,
  },
  not_configured: {
    label: "Not configured",
    className:
      "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300",
    Icon: MinusCircle,
  },
  unreachable: {
    label: "Unreachable",
    className:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300",
    Icon: AlertCircle,
  },
  error: {
    label: "Error",
    className:
      "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-300",
    Icon: XCircle,
  },
};

interface StatusBadgeProps {
  state: ReadinessCheckState;
  className?: string;
}

export function StatusBadge({ state, className }: StatusBadgeProps) {
  const config = STATE_CONFIG[state];
  const { Icon } = config;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
        config.className,
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{config.label}</span>
    </span>
  );
}
