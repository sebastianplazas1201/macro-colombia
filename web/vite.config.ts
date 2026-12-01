import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// En desarrollo la web (5173) pasa /api a FastAPI (8000); en producción la API sirve web/dist
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": { target: "http://localhost:8000", changeOrigin: true } } },
});
