import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import { cn } from "@/lib/utils";

interface FormAlertProps {
  variant: "error" | "success" | "info";
  message: string;
  className?: string;
}

const VARIANT_STYLES = {
  error: {
    container:
      "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200",
    Icon: AlertCircle,
    role: "alert" as const,
  },
  success: {
    container:
      "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-200",
    Icon: CheckCircle2,
    role: "status" as const,
  },
  info: {
    container:
      "border-slate-200 bg-slate-100 text-slate-900 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200",
    Icon: Info,
    role: "status" as const,
  },
};

export function FormAlert({ variant, message, className }: FormAlertProps) {
  const { container, Icon, role } = VARIANT_STYLES[variant];

  return (
    <div
      role={role}
      className={cn(
        "flex items-start gap-2.5 rounded-md border px-3.5 py-2.5 text-sm leading-relaxed",
        container,
        className,
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}
