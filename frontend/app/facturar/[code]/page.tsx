import { Suspense } from "react";
import { FacturarPortal } from "@/components/FacturarPortal";

export default async function FacturarCodePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const decoded = decodeURIComponent(code || "").toUpperCase();
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-background text-sm text-foreground-muted">Cargando portal…</div>}>
      <FacturarPortal initialCode={decoded} />
    </Suspense>
  );
}
