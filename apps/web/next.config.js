/** @type {import('next').NextConfig} */
const nextConfig = {
  
  // Arena live-preview origin (dev only)
  allowedDevOrigins: ['https://3000-idim9cdrhu94srrrntbi0.e2b.app'],
reactStrictMode: true,
  transpilePackages: [
    '@cyberdeck/pricing-engine',
    '@cyberdeck/security',
    '@cyberdeck/validation',
    '@cyberdeck/shared-types',
  ],
  experimental: {
    serverActions: {
      bodySizeLimit: '4mb',
    },
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      {
        source: '/api/:path*',
        headers: [{ key: 'Cache-Control', value: 'no-store' }],
      },
    ];
  },
};

module.exports = nextConfig;
