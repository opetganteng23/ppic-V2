import { config } from "dotenv";
import { defineConfig } from "vitest/config";
import path from "node:path";

config({ path: ".env.local", quiet: true });

export default defineConfig({
  test: {
    environment: "node",
    fileParallelism: false,
    // Kode aplikasi (src/lib/prisma.ts) memakai DATABASE_URL; saat test arahkan ke database test.
    env: process.env.TEST_DATABASE_URL ? { DATABASE_URL: process.env.TEST_DATABASE_URL } : {},
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "server-only": path.resolve(import.meta.dirname, "tests/stubs/server-only.ts"),
    },
  },
});
