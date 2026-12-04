import type { Metadata } from "next";
import { headers } from "next/headers";
import { env } from "@/lib/env";
import { Poppins } from "next/font/google";
import "./globals.css";
import { ChatWidget } from "@/components/chat-widget";
import { GlobalBusy } from "@/components/states/global-busy";
import { ConfirmGuard } from "@/components/states/confirm-guard";
import { SessionWatch } from "@/components/session-watch";

const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
});

const DESCRIPTION =
  "Booking Flight Simulator Politeknik Penerbangan Indonesia Curug: Full Flight Simulator & Flight Training Device Boeing dan Airbus. Dry lease per jam atau training dengan instruktur (wet lease).";

export const metadata: Metadata = {
  metadataBase: new URL(env.appUrl),
  title: { default: "Flight Simulator PPI Curug", template: "%s · Flight Simulator PPI Curug" },
  description: DESCRIPTION,
  applicationName: "Flight Simulator PPI Curug",
  keywords: ["simulator penerbangan", "flight simulator", "PPI Curug", "Politeknik Penerbangan Indonesia Curug", "Boeing 737", "Airbus A320", "full flight simulator", "FFS", "FTD", "type rating", "sewa simulator"],
  openGraph: {
    type: "website",
    locale: "id_ID",
    siteName: "Flight Simulator PPI Curug",
    title: "Flight Simulator Politeknik Penerbangan Indonesia Curug",
    description: DESCRIPTION,
    url: "/",
  },
  twitter: { card: "summary_large_image", title: "Flight Simulator Politeknik Penerbangan Indonesia Curug", description: DESCRIPTION },
  robots: { index: true, follow: true },
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Membaca header membuat semua halaman dirender dinamis, syarat agar Next.js menyisipkan nonce CSP ke script-nya.
  await headers();
  return (
    <html
      lang="id"
      className={`${poppins.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <ChatWidget />
        <ConfirmGuard />
        <SessionWatch />
        <GlobalBusy />
      </body>
    </html>
  );
}
