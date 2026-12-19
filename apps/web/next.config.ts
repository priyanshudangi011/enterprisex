import type { NextConfig } from 'next';
import path from 'node:path';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../..'),
  async rewrites() {
    if (process.env.ENTERPRISEX_GATEWAY !== 'true') return [];
    return [
      { source: '/api/:path*', destination: 'http://127.0.0.1:4080/api/:path*' },
      { source: '/services/finance/:path*', destination: 'http://127.0.0.1:8081/:path*' },
      { source: '/services/bi/:path*', destination: 'http://127.0.0.1:8082/:path*' },
    ];
  },
};

export default nextConfig;
