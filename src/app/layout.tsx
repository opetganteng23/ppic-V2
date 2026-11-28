import type { Metadata } from "next";
import { headers } from "next/headers";
import { Poppins } from "next/font/google";
import "./globals.css";
import { ChatWidget } from "@/components/chat-widget";
import { GlobalBusy } from "@/components/states/global-busy";
import { ConfirmGuard } from "@/components/states/confirm-guard";

const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Simulator PPI Curug", template: "%s · Simulator PPI Curug" },
  description: "Pemesanan simulator penerbangan PPI Curug",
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
        <GlobalBusy />
      </body>
    </html>
  );
}
