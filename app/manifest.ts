import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Kally Wrld',
    short_name: 'Kally',
    description: 'Your Music. Your World.',
    start_url: '/',
    display: 'standalone',
    background_color: '#000000',
    theme_color: '#000000',
    icons: [
      { src: '/brand/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { src: '/brand/favicon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  }
}
