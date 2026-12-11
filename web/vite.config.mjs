import { defineConfig } from "vite";

export default defineConfig({
  base: "/web/",
  build: {
    outDir: "../dist/web",
    emptyOutDir: true,
    license: true,
  },
});
