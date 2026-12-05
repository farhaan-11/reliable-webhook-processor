import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Operations — Surpluss Webhook Processor',
  description: 'View received events, their state, and attempt history.',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
