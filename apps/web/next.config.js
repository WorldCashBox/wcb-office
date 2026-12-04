/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@wcb/ui"],
  async rewrites() {
    const api = process.env.OFFICE_API_URL || "http://127.0.0.1:8010";
    const mcpMetadata = [
      "/.well-known/oauth-protected-resource/api/v1/mcp",
      "/.well-known/oauth-authorization-server/api/v1/mcp-oauth",
    ];
    return [
      ...mcpMetadata.map((path) => ({ source: path, destination: api + path })),
      {
        source: "/api/v1/:path*",
        destination: `${api}/api/v1/:path*`,
      },
    ];
  },
  async headers() {
    return [{
      source: "/mcp/authorize",
      headers: [
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Cache-Control", value: "private, no-store" },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    }];
  },
};

module.exports = nextConfig;
