import type { Metadata } from "next";
import { Poppins } from "next/font/google";
import "./globals.css";
import { ChatWidget } from "@/components/chat-widget";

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

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="id"
      className={`${poppins.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <ChatWidget />
      </body>
    </html>
  );
}
