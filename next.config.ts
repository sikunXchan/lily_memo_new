import type { NextConfig } from "next";

// One id per build, baked into both the client bundle and /api/version, so an
// installed app that stayed open across a deploy can tell it is running an old
// build (lib/appUpdate.ts). On Vercel this is the deployed commit.
const BUILD_ID = process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || `local-${Date.now()}`;

const nextConfig: NextConfig = {
  env: { LILY_BUILD_ID: BUILD_ID },
  transpilePackages: ['pdfjs-dist'],
  serverExternalPackages: ['@libsql/client'],
  webpack: (config, { webpack }) => {
    // pdfjs-dist optionally imports 'canvas' for server-side rendering; not needed in browser
    config.resolve.alias = {
      ...config.resolve.alias,
      canvas: false,
    };
    // pptxgenjs's ESM build references node:* core modules (only used for
    // server-side remote image fetching, which we never do). Strip the
    // `node:` scheme and stub the Node-only modules out for the browser.
    config.plugins.push(
      new webpack.NormalModuleReplacementPlugin(/^node:/, (resource: { request: string }) => {
        resource.request = resource.request.replace(/^node:/, '');
      }),
    );
    config.resolve.fallback = {
      ...config.resolve.fallback,
      https: false,
      http: false,
      fs: false,
      os: false,
      path: false,
    };
    // @imgly/background-removal uses WASM + web workers at runtime (loaded
    // from CDN). Enable async WebAssembly so webpack doesn't choke on the
    // .wasm imports inside onnxruntime-web.
    config.experiments = {
      ...config.experiments,
      asyncWebAssembly: true,
    };
    return config;
  },
};

export default nextConfig;
