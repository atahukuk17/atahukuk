import type { NextConfig } from "next";

const isStaticExport = process.env.STATIC_EXPORT === "1";
const apiOrigin = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

const nextConfig: NextConfig = isStaticExport
  ? {
      output: "export",
      images: { unoptimized: true },
    }
  : {
      async rewrites() {
        return [
          {
            source: "/api/:path*",
            destination: `${apiOrigin}/api/:path*`,
          },
        ];
      },
    };

export default nextConfig;
