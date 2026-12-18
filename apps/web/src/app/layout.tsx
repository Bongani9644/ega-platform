import '@fontsource-variable/inter';
import './globals.css';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: { default: 'EGA Connect', template: '%s · EGA Connect' },
  description: 'Enterprise Growth Alliance: building businesses, connecting opportunities, creating impact.',
  icons: { icon: '/favicon.png' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-ZA">
      <body>
        <a href="#content" className="skip">Skip to content</a>
        {children}
      </body>
    </html>
  );
}
