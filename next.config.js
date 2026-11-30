/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // @node-rs/argon2 ships a prebuilt .node binary; webpack can't parse it, so keep
  // it external on the server and load via require at runtime.
  experimental: {
    serverComponentsExternalPackages: ["@node-rs/argon2"],
  },
};

module.exports = nextConfig;
