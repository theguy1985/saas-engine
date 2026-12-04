import path from "node:path";
import type { NextConfig } from "next";

const devDistDir =
  process.env.NODE_ENV === "development" &&
  process.env.NEXT_DIST_DIR?.startsWith(".next") &&
  !process.env.NEXT_DIST_DIR.includes("..")
    ? process.env.NEXT_DIST_DIR
    : undefined;

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.join(import.meta.dirname, "../../"),
  serverExternalPackages: ["postgres"],
  poweredByHeader: false,
  ...(devDistDir ? { distDir: devDistDir } : {}),
};

export default nextConfig;
