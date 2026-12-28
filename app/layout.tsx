import { Analytics } from '@vercel/analytics/next'
import { Inter, Space_Grotesk, Geist_Mono } from 'next/font/google'
import type { Metadata, Viewport } from 'next'
import { Providers } from '@/components/providers'
import './globals.css'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' })
const spaceGrotesk = Space_Grotesk({ subsets: ['latin'], variable: '--font-space' })
const geistMono = Geist_Mono({ subsets: ['latin'], variable: '--font-geist-mono' })

export const metadata: Metadata = {
  metadataBase: new URL('https://kally.world'),
  title: { default: 'Kally Wrld | Your Music. Your World.', template: '%s | Kally Wrld' },
  description: 'Independent music distribution and artist services. Release your music worldwide, keep your rights, and track royalties transparently.',
  openGraph: {
    title: 'Kally Wrld | Your Music. Your World.',
    description: 'Independent music distribution and artist services.',
    images: [{ url: '/brand/kally-banner.jpg', width: 1983, height: 793, alt: 'Kally Wrld — Your Music. Your World.' }],
  },
  twitter: { card: 'summary_large_image', images: ['/brand/kally-banner.jpg'] },
  icons: {
    icon: [{ url: '/brand/favicon-32.png', type: 'image/png', sizes: '32x32' }, { url: '/brand/favicon-512.png', type: 'image/png', sizes: '512x512' }],
    apple: '/brand/apple-touch-icon.png',
  },
}

export const viewport: Viewport = {
  colorScheme: 'dark light',
  themeColor: '#000000',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" data-scroll-behavior="smooth" className={`bg-background ${inter.variable} ${spaceGrotesk.variable} ${geistMono.variable}`}>
      <body className="font-sans antialiased">
        <Providers>{children}</Providers>
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
