import type { Metadata } from 'next';
import './globals.css';
import { Providers } from '@/components/Providers';

export const metadata: Metadata = {
  title: 'EnterpriseX — Integrated Finance, Procurement, Inventory & Sales ERP',
  description: 'Commercial-grade educational ERP platform covering P2P, O2C, double-entry accounting, WAC inventory, BI analytics, RAG, and bounded agentic workflows.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body className="min-h-screen antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
