import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../www/omniread",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false
  },
  server: {
    port: 5175,
    strictPort: false
  }
});
