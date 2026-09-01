/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@wcb/ui"],
  async rewrites() {
    const api = process.env.OFFICE_API_URL || "http://127.0.0.1:8010";
    return [
      {
        source: "/api/v1/:path*",
        destination: `${api}/api/v1/:path*`,
      },
    ];
  },
};

module.exports = nextConfig;
