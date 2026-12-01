/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    unoptimized: true,
  },
  async rewrites() {
    const apiServerUrl = process.env.API_SERVER_URL?.replace(/\/+$/, "")
    if (!apiServerUrl) return []
    return [{ source: "/v1/api/:path*", destination: `${apiServerUrl}/v1/api/:path*` }]
  },
}

export default nextConfig
