/**
 * scripts/dev.ts
 *
 * Development launcher — starts both the Vite dev server and Electrobun
 * concurrently in a single terminal session.
 *
 * Usage:
 *   bun run dev     (or: bun start)
 *
 * What it does:
 *  1. Spawns `pnpm dev` inside the React + Vite music app directory.
 *     This starts the Vite HMR server on http://localhost:5173.
 *
 *  2. Waits 3 seconds for Vite to initialise.
 *
 *  3. Spawns `electrobun dev --watch` with ELECTROBUN_ENV=development.
 *     The Electrobun main process (src/bun/index.ts) reads this variable
 *     and opens its BrowserWindow pointing at http://localhost:5173 instead
 *     of the views:// bundle.
 *
 * Result:
 *  - The desktop window shows the React app with full Hot Module Replacement.
 *  - Saving any file in the React app instantly updates the running window.
 *  - Electrobun --watch rebuilds the Bun main process on changes to src/bun/.
 *
 * Ctrl+C kills both processes cleanly.
 */

import { join } from "node:path";

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const ELECTROBUN_ROOT = join(import.meta.dir, "..");
const REACT_APP_DIR = join(
  ELECTROBUN_ROOT,
  "..",
  "Music App",
  "music-app-text-v2-webapp-supabase",
);

// ---------------------------------------------------------------------------
// Banner
// ---------------------------------------------------------------------------

console.log("");
console.log("╔══════════════════════════════════════════════════════╗");
console.log("║         Music App  —  Development Mode               ║");
console.log("╠══════════════════════════════════════════════════════╣");
console.log("║  Vite dev server  →  http://localhost:5173            ║");
console.log("║  Electrobun loads the app from the dev server         ║");
console.log("║  Hot Module Replacement (HMR) is fully active         ║");
console.log("║  Press Ctrl+C to stop all processes                   ║");
console.log("╚══════════════════════════════════════════════════════╝");
console.log("");

// ---------------------------------------------------------------------------
// Step 1: Start Vite dev server
// ---------------------------------------------------------------------------
// PowerShell is used to ensure pnpm resolves correctly on Windows.
// The process is spawned in the background (non-blocking).
// ---------------------------------------------------------------------------

console.log("⚡ Starting Vite dev server...");

const viteProc = Bun.spawn(
  ["powershell", "-NoProfile", "-Command", "pnpm dev"],
  {
    cwd: REACT_APP_DIR,
    stdout: "inherit",
    stderr: "inherit",
  },
);

// ---------------------------------------------------------------------------
// Step 2: Wait for Vite to bind on :5173
// ---------------------------------------------------------------------------
// A simple sleep is used rather than polling because the Vite output is
// streamed to the shared stdout above and timing is predictable.
// ---------------------------------------------------------------------------

console.log("⏳ Waiting for Vite to initialise (3 s)...\n");
await Bun.sleep(3000);

// ---------------------------------------------------------------------------
// Step 3: Start Electrobun in dev/watch mode
// ---------------------------------------------------------------------------
// ELECTROBUN_ENV=development is passed via the env option.  The main process
// in src/bun/index.ts reads this and opens the window at localhost:5173.
// ---------------------------------------------------------------------------

console.log("🖥️  Starting Electrobun (dev --watch)...\n");

const electrobunProc = Bun.spawn(
  ["powershell", "-NoProfile", "-Command", "electrobun dev --watch"],
  {
    cwd: ELECTROBUN_ROOT,
    stdout: "inherit",
    stderr: "inherit",
    env: { ...process.env, ELECTROBUN_ENV: "development" },
  },
);

// ---------------------------------------------------------------------------
// Graceful shutdown on Ctrl+C
// ---------------------------------------------------------------------------

const shutdown = () => {
  console.log("\n🛑 Stopping Vite and Electrobun...");
  try { viteProc.kill(); } catch { /* already exited */ }
  try { electrobunProc.kill(); } catch { /* already exited */ }
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// Wait for both processes to finish (they run until Ctrl+C).
await Promise.all([viteProc.exited, electrobunProc.exited]);
