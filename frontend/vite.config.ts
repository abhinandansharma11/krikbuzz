import { defineConfig } from "vite";
import { copyFileSync } from "node:fs";
export default defineConfig({
  build: { rollupOptions: { output: { entryFileNames: "app.js" } } },
  plugins: [
    {
      name: "local-fonts",
      closeBundle() {
        copyFileSync(
          "../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
          "dist/geist.woff2",
        );
        copyFileSync(
          "../node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2",
          "dist/score.woff2",
        );
      },
    },
  ],
});
