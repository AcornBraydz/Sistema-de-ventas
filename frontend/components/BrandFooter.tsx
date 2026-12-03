"use client";

import { useTranslation } from "@/components/I18nProvider";

export function BrandFooter({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <p className={`text-center text-[11px] leading-tight text-foreground/40 ${className ?? ""}`}>
      {t("brand.developedBy")}{" "}
      <span className="font-medium text-foreground/60">Palomera POS</span>
    </p>
  );
}
