import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./", import.meta.url)) } },
  test: {
    include: ["test/**/*.test.ts"],
    // Every test file gets its own in-memory database and fake keys; nothing
    // here touches the network (see test/fake-web.ts).
    env: { DATABASE_URL: ":memory:", SESSION_SECRET: "test-secret", ITAD_API_KEY: "test-key" },
  },
});
