import type { Metadata, Viewport } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'Repbook — Your training, on record', description: 'Your private workout log, pull-up progression and bodyweight journal.', robots: { index: false, follow: false }, appleWebApp: { capable: true, title: 'Repbook', statusBarStyle: 'default' } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#f6f8fb' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
