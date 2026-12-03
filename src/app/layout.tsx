import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Laapiz Ops",
  description: "Stock, orders and profit across Temu, Amazon, eBay, TikTok Shop and Shopify",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-GB" className="h-full antialiased">
      <body className="min-h-full bg-slate-50 text-slate-900">{children}</body>
    </html>
  );
}
