/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // mongodb is server-only; keep it out of the client bundle (Next 14 key)
  experimental: { serverComponentsExternalPackages: ["mongodb"] },
};

export default nextConfig;
