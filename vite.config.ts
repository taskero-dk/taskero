import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import preact from "@preact/preset-vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";

const currentDir = dirname(fileURLToPath(import.meta.url));
const androidOutDir = resolve(currentDir, "android/app/src/main/assets/www");
const iosOutDir = resolve(currentDir, "ios/Taskero/Resources/www");
const androidModelsDir = resolve(
  currentDir,
  "android/app/src/main/assets/models",
);
const iosModelsDir = resolve(currentDir, "ios/Taskero/Resources/models");

function mirrorToIosWww(): Plugin {
  return {
    name: "mirror-to-ios-www",
    closeBundle() {
      rmSync(iosOutDir, { recursive: true, force: true });
      mkdirSync(iosOutDir, { recursive: true });
      cpSync(androidOutDir, iosOutDir, { recursive: true });

      mkdirSync(iosModelsDir, { recursive: true });
      for (const fileName of ["model_meta.json", "vocab.txt"]) {
        const src = resolve(androidModelsDir, fileName);
        if (existsSync(src)) {
          cpSync(src, resolve(iosModelsDir, fileName));
        }
      }
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [preact(), tailwindcss(), mirrorToIosWww()],
  build: {
    outDir: "android/app/src/main/assets/www",
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        main: resolve(currentDir, "index.html"),
        bgSync: resolve(currentDir, "bg-sync.html"),
      },
    },
  },
});
