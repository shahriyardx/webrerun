import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the Go server runs on :8080 with WR_UI_ORIGIN=http://localhost:5173.
const go = "http://localhost:8080";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  // Go embeds web/dist into the binary.
  build: { outDir: "../web/dist", emptyOutDir: true },
  server: { proxy: { "/api": go, "/auth": go, "/v1": go, "/r.js": go } },
});
