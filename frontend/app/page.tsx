import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import {
  WifiOff,
  Lock,
  Receipt,
  ScanBarcode,
  Users,
  GitFork,
  ChevronDown,
} from "lucide-react";
import { BrandFooter } from "@/components/BrandFooter";
import { HomeAuthRedirect } from "@/components/HomeAuthRedirect";
import { LanguageToggle } from "@/components/LanguageToggle";
import { QuickstartCommand } from "@/components/QuickstartCommand";
import { ReceiptHero } from "@/components/ReceiptHero";
import { DEFAULT_LANGUAGE, isLanguage, LANGUAGE_COOKIE, translate } from "@/lib/i18n";

const title = "Palomera POS – Punto de venta sin internet, código abierto y sin suscripción";
const description =
  "Palomera POS es un sistema de punto de venta (POS) gratuito y de código abierto para negocios de palomitas. Funciona totalmente sin conexión, autoalojado en tu propia computadora, sin mensualidades ni comisiones por venta.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/" },
  openGraph: { title, description, url: "/" },
  twitter: { title, description },
};

const GITHUB_URL = "https://github.com/Raktim94/nodedr-pos";

export default async function HomePage() {
  const cookieStore = await cookies();
  const cookieLanguage = cookieStore.get(LANGUAGE_COOKIE)?.value;
  const language = isLanguage(cookieLanguage) ? cookieLanguage : DEFAULT_LANGUAGE;
  const t = (key: Parameters<typeof translate>[1]) => translate(language, key);

  const features = [
    { icon: WifiOff, title: t("home.feat1Title"), body: t("home.feat1Body") },
    { icon: Lock, title: t("home.feat2Title"), body: t("home.feat2Body") },
    { icon: Receipt, title: t("home.feat3Title"), body: t("home.feat3Body") },
    { icon: ScanBarcode, title: t("home.feat4Title"), body: t("home.feat4Body") },
    { icon: Users, title: t("home.feat5Title"), body: t("home.feat5Body") },
    { icon: GitFork, title: t("home.feat6Title"), body: t("home.feat6Body") },
  ];

  const comparisonRows: [string, string, string][] = [
    [t("home.cmp1Label"), t("home.cmp1Ours"), t("home.cmp1Theirs")],
    [t("home.cmp2Label"), t("home.cmp2Ours"), t("home.cmp2Theirs")],
    [t("home.cmp3Label"), t("home.cmp3Ours"), t("home.cmp3Theirs")],
    [t("home.cmp4Label"), t("home.cmp4Ours"), t("home.cmp4Theirs")],
    [t("home.cmp5Label"), t("home.cmp5Ours"), t("home.cmp5Theirs")],
  ];

  const faqs = [
    { q: t("home.faq1Q"), a: t("home.faq1A") },
    { q: t("home.faq2Q"), a: t("home.faq2A") },
    { q: t("home.faq3Q"), a: t("home.faq3A") },
    { q: t("home.faq4Q"), a: t("home.faq4A") },
    { q: t("home.faq5Q"), a: t("home.faq5A") },
  ];

  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };

  return (
    <>
      <HomeAuthRedirect />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
      <main className="relative mx-auto flex w-full max-w-5xl flex-1 flex-col gap-20 px-4 py-12 sm:py-16">
        <div className="absolute right-4 top-4">
          <LanguageToggle />
        </div>
        <section className="flex flex-col items-center gap-10 lg:flex-row lg:items-center lg:gap-14">
          <div className="flex flex-col items-center gap-6 text-center lg:items-start lg:text-left">
            <h1 className="max-w-xl text-3xl font-bold tracking-tight text-foreground sm:text-5xl">
              {t("home.heroTitle")}
            </h1>
            <p className="max-w-lg text-balance text-base text-foreground/70 sm:text-lg">
              {t("home.heroDesc")}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 lg:justify-start">
              <Link
                href="/onboarding"
                className="inline-flex items-center gap-2 rounded-lg bg-brand px-5 py-2.5 text-sm font-semibold text-brand-foreground shadow-sm transition-all hover:-translate-y-px hover:opacity-90 hover:shadow-lg hover:shadow-brand/20"
              >
                {t("home.getStarted")}
              </Link>
              <Link
                href="/login"
                className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface-muted px-5 py-2.5 text-sm font-semibold text-foreground transition-colors hover:bg-border"
              >
                {t("home.signIn")}
              </Link>
            </div>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-sm text-foreground/60 underline-offset-2 hover:text-foreground hover:underline"
            >
              <GitFork className="h-3.5 w-3.5" aria-hidden="true" />
              {t("home.viewSource")}
            </a>
          </div>
          <div className="flex w-full justify-center lg:w-auto lg:justify-end">
            <ReceiptHero />
          </div>
        </section>

        <section aria-labelledby="features-heading" className="flex flex-col gap-6">
          <h2 id="features-heading" className="text-xl font-semibold text-foreground">
            {t("home.whyTitle")}
          </h2>
          <div className="grid grid-cols-1 gap-x-8 divide-y divide-border rounded-xl border border-border sm:grid-cols-2 sm:divide-y-0">
            {features.map(({ icon: Icon, title: featTitle, body }, i) => (
              <div
                key={featTitle}
                className={`flex gap-4 px-5 py-5 ${i % 2 === 0 ? "sm:border-r sm:border-border" : ""} ${i >= 2 ? "sm:border-t sm:border-border" : ""}`}
              >
                <Icon className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
                <div>
                  <h3 className="font-semibold text-foreground">{featTitle}</h3>
                  <p className="mt-1 text-sm text-foreground/70">{body}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section aria-labelledby="compare-heading" className="flex flex-col gap-6">
          <h2 id="compare-heading" className="text-xl font-semibold text-foreground">
            {t("home.compareTitle")}
          </h2>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[480px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b-2 border-border">
                  <th className="px-4 py-3 font-semibold text-foreground/70">&nbsp;</th>
                  <th className="px-4 py-3 font-semibold text-foreground">Palomera POS</th>
                  <th className="px-4 py-3 font-semibold text-foreground/70">{t("home.compareTypical")}</th>
                </tr>
              </thead>
              <tbody>
                {comparisonRows.map(([label, ours, theirs]) => (
                  <tr key={label} className="border-b border-border last:border-0">
                    <th scope="row" className="px-4 py-3 font-medium text-foreground/70">{label}</th>
                    <td className="px-4 py-3 text-foreground">{ours}</td>
                    <td className="px-4 py-3 text-foreground/60">{theirs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="faq-heading" className="flex flex-col gap-6">
          <h2 id="faq-heading" className="text-xl font-semibold text-foreground">
            {t("home.faqTitle")}
          </h2>
          <div className="divide-y divide-border rounded-xl border border-border">
            {faqs.map((f) => (
              <details key={f.q} className="faq-row group px-5 py-4">
                <summary className="flex cursor-pointer items-center justify-between gap-4 font-medium text-foreground">
                  {f.q}
                  <ChevronDown
                    className="h-4 w-4 shrink-0 text-foreground/50 transition-transform duration-200 group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <p className="mt-3 text-sm text-foreground/70">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="flex flex-col items-center gap-4 rounded-xl border border-border bg-surface-muted px-6 py-10 pb-8 text-center">
          <h2 className="text-2xl font-semibold text-foreground">{t("home.ctaTitle")}</h2>
          <p className="max-w-xl text-sm text-foreground/70">{t("home.ctaDesc")}</p>
          <QuickstartCommand />
          <p className="max-w-xl text-xs text-foreground/60">
            {t("home.ctaCasa")}
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 hover:text-foreground"
            >
              {t("home.ctaGithub")}
            </a>
            .
          </p>
        </section>

        <BrandFooter />
      </main>
    </>
  );
}
