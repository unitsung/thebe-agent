import { defineConfig } from "vite";

export default defineConfig({
  base: "/admin/",
  build: {
    outDir: "../dist/admin",
    emptyOutDir: true,
    license: true,
  },
});
