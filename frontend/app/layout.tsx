import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { themeInitScript } from "@/lib/theme";
import { DEFAULT_LANGUAGE, isLanguage, LANGUAGE_COOKIE } from "@/lib/i18n";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:1994";
const description =
  "Palomera POS es un sistema gratuito y de código abierto para punto de venta y control de inventario, diseñado para funcionar sin conexión en tu negocio de palomitas. Sin suscripciones ni internet obligatorio.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Palomera POS | Punto de venta e inventario sin conexión",
    template: "%s | Palomera POS",
  },
  description,
  manifest: "/manifest.webmanifest",
  openGraph: {
    type: "website",
    siteName: "Palomera POS",
    title: "Palomera POS | Punto de venta e inventario sin conexión",
    description,
  },
  twitter: {
    card: "summary",
    title: "Palomera POS | Punto de venta e inventario sin conexión",
    description,
  },
};

const structuredData = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Palomera POS",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Windows, Linux, Docker",
  description,
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "MXN",
  },
  publisher: {
    "@type": "Organization",
    name: "Palomera POS",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const cookieLanguage = cookieStore.get(LANGUAGE_COOKIE)?.value;
  const language = isLanguage(cookieLanguage) ? cookieLanguage : DEFAULT_LANGUAGE;

  return (
    <html
      lang={language}
      data-theme="light"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
        <Providers initialLanguage={language}>{children}</Providers>
      </body>
    </html>
  );
}
