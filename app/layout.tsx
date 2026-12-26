import type { Metadata, Viewport } from 'next';
import { Shell } from '@/components/app';
import './globals.css';

export const metadata: Metadata = { title: 'Coinfolio', description: 'Read-only Binance portfolio dashboard' };
export const viewport: Viewport = { themeColor: '#0a0d14' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
