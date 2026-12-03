/** @type {import('next').NextConfig} */
const STATIC_ASSET_HEADERS = [
  {
    key: 'Cache-Control',
    value: 'public, max-age=86400, stale-while-revalidate=604800',
  },
];

const nextConfig = {
  reactStrictMode: true,
  async headers() {
    return [
      { source: '/favicon.svg', headers: STATIC_ASSET_HEADERS },
      { source: '/favicon.ico', headers: STATIC_ASSET_HEADERS },
      { source: '/favicon-32.png', headers: STATIC_ASSET_HEADERS },
      { source: '/apple-touch-icon.png', headers: STATIC_ASSET_HEADERS },
      { source: '/icon-192.png', headers: STATIC_ASSET_HEADERS },
      { source: '/icon-512.png', headers: STATIC_ASSET_HEADERS },
      { source: '/og-image.png', headers: STATIC_ASSET_HEADERS },
      { source: '/site.webmanifest', headers: STATIC_ASSET_HEADERS },
    ];
  },
}

module.exports = nextConfig
