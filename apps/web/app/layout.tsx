import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'CyberDeck - Cyber Cafe Operations Platform',
    template: '%s | CyberDeck',
  },
  description:
    'Universal cyber cafe management: workstation control, browsing timers, verified payments and complete business visibility.',
  manifest: '/manifest.webmanifest',
};

export const viewport: Viewport = {
  themeColor: '#080D1B',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        <link rel="preconnect" href="https://rsms.me/" />
        <link rel="stylesheet" href="https://rsms.me/inter/inter.css" />
      </head>
      <body className="min-h-screen bg-[#080D1B] text-slate-200 antialiased">
        {children}
      </body>
    </html>
  );
}
