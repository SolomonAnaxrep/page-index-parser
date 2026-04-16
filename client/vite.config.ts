import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function readServerPortFromEnvFile(): number {
  const envPath = path.resolve(__dirname, "../server/.env");
  if (!existsSync(envPath)) return 3001;
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = /^\s*PORT\s*=\s*(\d+)\s*$/.exec(line);
    if (m) return Number(m[1]);
  }
  return 3001;
}

const apiPort = readServerPortFromEnvFile();

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: `http://localhost:${apiPort}`,
        changeOrigin: true,
      },
    },
  },
});
