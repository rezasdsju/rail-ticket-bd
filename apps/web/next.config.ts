import type { NextConfig } from 'next';

/**
 * Validates and normalises API_PROXY_TARGET at build/start time. The Next app
 * proxies /api/* to the Express API so browser cookies stay first-party and no
 * cross-origin/CORS surface is introduced (ARCHITECTURE.md §1).
 */
function getApiProxyTarget(): string {
  const raw = process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:4000';

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid API_PROXY_TARGET: expected an absolute http(s) URL');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Invalid API_PROXY_TARGET: protocol must be http or https');
  }

  if (url.username !== '' || url.password !== '') {
    throw new Error('Invalid API_PROXY_TARGET: credentials are not allowed in the URL');
  }

  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    throw new Error('Invalid API_PROXY_TARGET: must be an origin without path, query, or hash');
  }

  return url.origin;
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Do not let `next dev`/`next build` write generated agent-instruction files
  // into the repository.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${getApiProxyTarget()}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
