import type { NextConfig } from 'next';
const config: NextConfig = { poweredByHeader: false, reactStrictMode: true, experimental: { serverActions: { bodySizeLimit: '32kb' } } };
export default config;
