const path = require('path');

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
  /**
   * Explicit path aliases mirroring tsconfig.json "paths".
   * Next only applies tsconfig paths when it can resolve the `typescript`
   * package from this directory; on some CI layouts (e.g. Vercel monorepo
   * installs) that resolution fails silently and every `@lib/*` import
   * breaks with "Module not found". These webpack aliases work regardless.
   */
  webpack(config) {
    const appDir = __dirname;
    const repoRoot = path.join(appDir, '..', '..');
    config.resolve.alias = {
      ...config.resolve.alias,
      '@lib': path.join(appDir, 'lib'),
      '@components': path.join(appDir, 'components'),
      '@services': path.join(appDir, 'services'),
      '@features': path.join(appDir, 'features'),
      '@': path.join(appDir, 'app'),
      '@cyberdeck/pricing-engine': path.join(repoRoot, 'packages', 'pricing-engine', 'src', 'index.ts'),
      '@cyberdeck/security': path.join(repoRoot, 'packages', 'security', 'src', 'index.ts'),
      '@cyberdeck/validation': path.join(repoRoot, 'packages', 'validation', 'src', 'index.ts'),
      '@cyberdeck/shared-types': path.join(repoRoot, 'packages', 'shared-types', 'src', 'index.ts'),
    };
    return config;
  },
};

module.exports = nextConfig;
