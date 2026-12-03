"use client";

import { Suspense } from "react";
import { FacturarPortal } from "@/components/FacturarPortal";

export default function FacturarPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-background text-sm text-foreground-muted">Cargando portal…</div>}>
      <FacturarPortal />
    </Suspense>
  );
}
