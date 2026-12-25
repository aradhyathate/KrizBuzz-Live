import type { Metadata, Viewport } from 'next';
import { SiteHeader } from '@/components/common/SiteHeader';
import { AuthProvider } from '@/components/providers/AuthProvider';
import { QueryProvider } from '@/components/providers/QueryProvider';
import { ServiceWorkerRegistrar } from '@/components/pwa/ServiceWorkerRegistrar';
import './globals.css';

export const metadata: Metadata = {
  title: 'Krikbuzz Live — Real-time Cricket Match Centre',
  description:
    'Live ball-by-ball cricket match centre with AI commentary, over predictions, fan chat, and grounded match Q&A.',
  manifest: '/manifest.json',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#090f1d',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-background font-sans text-foreground">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground"
        >
          Skip to content
        </a>
        <QueryProvider>
          <AuthProvider>
            <ServiceWorkerRegistrar />
            <SiteHeader />
            <main id="main-content">{children}</main>
          </AuthProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
