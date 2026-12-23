import type { NextConfig } from "next";
import { assertPreviewIsolated } from "./src/lib/deploy-guard";

assertPreviewIsolated(process.env);

/** Cabeçalhos de segurança aplicados a todas as páginas. */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=()" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // Em desenvolvimento o Next escreve os argumentos das Server Actions no terminal: o login mostraria a senha.
  logging: { serverFunctions: false },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // O painel e o login nunca podem ser exibidos dentro de iframes (clickjacking).
      // Os formulários públicos (/f/...) continuam incorporáveis.
      {
        source: "/((?!f/|api/public/).*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
};

export default nextConfig;
