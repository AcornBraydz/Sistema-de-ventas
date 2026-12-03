"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { useTranslation } from "@/components/I18nProvider";

type SyncStatus = { enabled: boolean; online: boolean; pending: number };
const statusKey = ["cloud-sync-status"];

export function CloudSyncStatus({ enabled }: { enabled: boolean }) {
  const { language } = useTranslation();
  const isSpanish = language === "es";
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: statusKey,
    queryFn: () => api.get<SyncStatus>("/sync/status"),
    enabled,
    refetchInterval: 15_000,
    retry: false,
  });
  const retry = useMutation({
    mutationFn: () => api.post<SyncStatus>("/sync/trigger"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: statusKey }),
  });

  if (!enabled || !status.data?.enabled) return null;
  const online = status.data.online && !status.isError;
  const label = online
    ? (isSpanish ? "En línea" : "Online")
    : (isSpanish ? `Sin conexión · ${status.data.pending} pendientes` : `Offline · ${status.data.pending} pending`);
  const retryLabel = isSpanish ? "Reintentar sincronización" : "Retry sync";
  return (
    <div className="flex items-center gap-1 px-4 text-xs text-foreground-muted lg:px-0">
      <span role="status">
        {retry.isError ? (isSpanish ? "Error al reintentar" : "Retry failed") : label}
      </span>
      <button
        type="button"
        aria-label={retryLabel}
        title={retryLabel}
        disabled={retry.isPending}
        onClick={() => retry.mutate()}
        className="grid min-h-12 min-w-12 place-items-center rounded-lg hover:bg-surface-muted disabled:opacity-50"
      >
        <RefreshCw className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
