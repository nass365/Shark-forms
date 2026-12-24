import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// A Vercel define NODE_ENV=production, e nesse modo o React não oferece o `act` que os testes de tela usam.
// Precisa valer antes de os processos de teste nascerem: por isso fica aqui, e não em `test.env`.
Object.assign(process.env, { NODE_ENV: "test" });

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    environment: "node",
    // Os testes de tela são pesados: folga para máquinas lentas, já que falhar bloqueia a publicação.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    env: { SUPABASE_SECRET_KEY: "test-secret-key" },
  },
});
