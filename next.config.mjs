const headers = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
];
export default {
  // React typings were not available where this was written. Run `npm run typecheck`, fix anything it reports, then delete this line.
  typescript: { ignoreBuildErrors: true },
  async headers() {
    return [{ source: '/:path*', headers }, { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] }];
  },
};
