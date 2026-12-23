// Copie le moteur WebAssembly d'onnxruntime dans public/ort pour le servir depuis le site.
import { copyFileSync, mkdirSync } from "node:fs";

mkdirSync("public/ort", { recursive: true });
for (const file of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
  copyFileSync(`node_modules/onnxruntime-web/dist/${file}`, `public/ort/${file}`);
}
