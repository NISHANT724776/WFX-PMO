import { defineConfig } from "@playwright/test";
import os from "node:os";
import path from "node:path";

// A throw-away stack: its own database, backend on 8100 and frontend on 3100. The real dev database and servers are never touched.
// It drives the installed Microsoft Edge, so nothing has to be downloaded.
const tmp = path.join(os.tmpdir(), "wfx_e2e");
const pw = process.env.E2E_PASSWORD ?? "E2e-Throwaway-Pass-1";
const backend = path.resolve(__dirname, "../../backend");
const py = path.join(backend, ".venv", "Scripts", "python.exe");
const env = {
  PYTHONPATH: backend,
  DATABASE_URL: `sqlite:///${tmp.replace(/\\/g, "/")}/e2e.db`, ENVIRONMENT: "development", SECRET_KEY: "e2e-secret-e2e-secret-e2e-secret-123",
  ADMIN_EMAIL: "admin@example.com", ADMIN_PASSWORD: pw, DEMO_PASSWORD: pw, SCHEDULER_ENABLED: "false", AUTO_MIGRATE: "false",
  E2E_INFO: path.join(tmp, "project.txt"), FRONTEND_URL: "http://localhost:3100", CORS_ORIGINS: "http://localhost:3100",
};

export default defineConfig({
  testDir: "./",
  testMatch: /.*\.spec\.ts/,
  timeout: 60_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3100", channel: "msedge", headless: true, trace: "retain-on-failure" },
  webServer: [
    {
      command: `cmd /c "(if exist "${tmp}" rmdir /s /q "${tmp}") & mkdir "${tmp}" & "${py}" "${path.resolve(__dirname, "prepare.py")}" && "${py}" -m uvicorn app.main:app --port 8100"`,
      cwd: backend, env, url: "http://127.0.0.1:8100/health", timeout: 120_000, reuseExistingServer: false,
    },
    { command: "npm run dev -- -p 3100", cwd: path.resolve(__dirname, ".."), env: { API_PROXY_URL: "http://127.0.0.1:8100" }, url: "http://localhost:3100/login", timeout: 180_000, reuseExistingServer: false },
  ],
});
