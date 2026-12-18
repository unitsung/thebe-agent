import { appendFile, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const webDir = dirname(fileURLToPath(import.meta.url));
const qrcodeLicensePath = resolve(webDir, "vendor/qrcode-generator/LICENSE");
const outDir = resolve(webDir, "../dist/web");

function preserveVendorLicense() {
  return {
    name: "preserve-vendor-license",
    async writeBundle() {
      const licenseText = (await readFile(qrcodeLicensePath, "utf8")).trim();
      const notice = `\n## qrcode-generator (vendored) (MIT)\n\n${licenseText}\n`;
      const licenseMdPath = resolve(outDir, ".vite/license.md");
      try {
        const existing = await readFile(licenseMdPath, "utf8");
        if (!existing.includes("Kazuhiko Arase")) {
          await appendFile(licenseMdPath, notice, "utf8");
        }
      } catch {
        await writeFile(
          resolve(outDir, "qrcode-generator-LICENSE.txt"),
          `${licenseText}\n`,
          "utf8"
        );
      }
    },
  };
}

export default defineConfig({
  base: "/web/",
  plugins: [preserveVendorLicense()],
  build: {
    outDir: "../dist/web",
    emptyOutDir: true,
    license: true,
  },
});
