import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@krikbuzz/contracts'],
};

export default nextConfig;
