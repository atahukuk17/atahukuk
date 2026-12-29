import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "@/components/AuthProvider";

export const metadata: Metadata = {
  title: "AtaHukuk — Şifreli Hukuk Arşivi & Belge Platformu",
  description: "AtaHukuk hukuk bürosu için AES-256 şifreli dilekçe arşivi, .udf ve .tif OCR belge yönetim sistemi.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="tr">
      <body>
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
