import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans, Outfit, Geist_Mono } from 'next/font/google';
import { SITE_URL, ogImageUrl, withBase } from '@/lib/site';
import './globals.css';

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-jakarta',
  display: 'swap',
});

const outfit = Outfit({
  subsets: ['latin'],
  variable: '--font-display',
  weight: ['600', '700'],
  display: 'swap',
});

const geistMono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-geist-mono',
  display: 'swap',
});

const DESCRIPTION =
  'Every PDF, print-perfect — merge, split, protect, whiten & enhance, plus JPG/PNG image conversion. 100% free, private & on-device.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Print Optimizer',
    template: '%s · Print Optimizer',
  },
  description: DESCRIPTION,
  alternates: {
    canonical: withBase('/'),
  },
  openGraph: {
    title: 'Print Optimizer',
    description: DESCRIPTION,
    url: withBase('/'),
    siteName: 'Print Optimizer',
    type: 'website',
    locale: 'en_US',
    images: [
      {
        url: ogImageUrl('home.png'),
        width: 1200,
        height: 630,
        type: 'image/png',
        alt: 'Print Optimizer',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Print Optimizer',
    description: DESCRIPTION,
    images: [
      {
        url: ogImageUrl('home.png'),
        alt: 'Print Optimizer',
      },
    ],
  },
  icons: {
    icon: [
      {
        url: `${withBase('/icon.svg')}`,
        type: 'image/svg+xml',
      },
      {
        url: `${withBase('/favicon-32x32.png')}`,
        type: 'image/png',
        sizes: '32x32',
      },
      {
        url: `${withBase('/favicon-48x48.png')}`,
        type: 'image/png',
        sizes: '48x48',
      },
      {
        url: `${withBase('/icon-192-v3.png')}`,
        type: 'image/png',
        sizes: '192x192',
      },
      {
        url: `${withBase('/icon-512-v3.png')}`,
        type: 'image/png',
        sizes: '512x512',
      },
    ],
    shortcut: `${withBase('/favicon.ico')}`,
    apple: [
      {
        url: `${withBase('/apple-icon.png')}`,
        type: 'image/png',
        sizes: '180x180',
      },
      {
        url: `${withBase('/icon-512-v3.png')}`,
        type: 'image/png',
        sizes: '512x512',
      },
    ],
    other: [
      {
        rel: 'mask-icon',
        color: '#3654D9',
        url: `${withBase('/icon-maskable-v3.svg')}`,
      },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Print Optimizer',
    startupImage: [
      {
        url: `${withBase('/icon-512-v3.png')}`,
        media:
          '(device-width: 390px) and (device-height: 844px) and (-webkit-device-pixel-ratio: 3)',
      },
    ],
  },
  formatDetection: {
    telephone: false,
  },
  other: {
    'msapplication-TileColor': '#0f172a',
    'msapplication-tap-highlight': 'no',
    // Google Search Console site verification — set NEXT_PUBLIC_GSC_VERIFICATION
    // in the hosting env (Vercel → Settings → Environment Variables) with the
    // token from the "HTML tag" method; the meta tag renders only when set.
    ...(process.env.NEXT_PUBLIC_GSC_VERIFICATION
      ? { 'google-site-verification': process.env.NEXT_PUBLIC_GSC_VERIFICATION }
      : {}),
  },
};

export const viewport: Viewport = {
  themeColor: '#020617',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

// Theme init: runs before hydration so the correct data-theme is set
// without a flash. Keep this as a plain inline script — Next.js static
// export (output:'export') emits many inline RSC scripts
// (self.__next_f.push...) that cannot be hashed individually. A
// hash-source CSP (sha256-...) would block those and break hydration
// (all 19 smoke tests + lighthouse NO_LCP). Until we can emit nonces
// for every inline script, keep 'unsafe-inline' for script-src.
// If you edit this script, no CSP hash regeneration is needed while
// 'unsafe-inline' is present.
/* If an app file fails to load (weak network on first open), reload once by itself. */
const LOAD_RECOVERY_SCRIPT = `(function(){addEventListener('error',function(e){var t=e.target,u=t&&(t.src||t.href);if(!u||u.indexOf('/_next/')<0||!navigator.onLine)return;try{var k='po:reloaded',n=Date.now();if(n-Number(sessionStorage.getItem(k)||0)<60000)return;sessionStorage.setItem(k,String(n));location.reload()}catch(x){}},true)})()`;

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('po:theme');if(t!=='light'&&t!=='dark'){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'}document.documentElement.setAttribute('data-theme',t);var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',t==='light'?'#f7f5ef':'#020617')}catch(e){}})()`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${jakarta.variable} ${outfit.variable} ${geistMono.variable} h-full bg-bg text-ink antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: LOAD_RECOVERY_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <meta
          httpEquiv="Content-Security-Policy"
          content="default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' https://script.google.com https://script.googleusercontent.com; object-src 'none'; base-uri 'self'; form-action 'self'"
        />
        <meta httpEquiv="X-Content-Type-Options" content="nosniff" />
        <meta
          httpEquiv="Referrer-Policy"
          content="strict-origin-when-cross-origin"
        />
      </head>
      <body
        className="min-h-full flex flex-col font-sans bg-bg text-ink selection:bg-primary selection:text-white"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}