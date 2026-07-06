/**
 * scripts/build-prep.ts
 *
 * Step 1 of the production build pipeline.
 *
 * What this does:
 *  1. Runs `pnpm run build` inside the React + Vite music app directory.
 *     Vite compiles all JSX/TS, bundles CSS, and writes hashed output to dist/.
 *  2. Clears the local `views-dist/` folder.
 *  3. Recursively copies the Vite `dist/` output into `views-dist/`.
 *
 * Why views-dist/?
 *  Electrobun's `copy` config maps `views-dist/index.html` →
 *  `views/mainview/index.html` inside the Electrobun bundle. This is the
 *  entry point that `views://mainview/index.html` resolves to at runtime.
 *
 *  Hashed asset files (e.g. `assets/index-abc123.js`) cannot be listed in
 *  the static `copy` config because their names change on every build.
 *  Those files are handled by `scripts/build-post.ts` after `electrobun build`
 *  has created the output directory.
 *
 * Run via: bun run build:prep
 *          (automatically called by: bun run build)
 */

import { join } from "node:path";
import { existsSync, cpSync, rmSync } from "node:fs";

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/** Root of this ElectronBun project. */
const ELECTROBUN_ROOT = join(import.meta.dir, "..");

/**
 * Absolute path to the React + Vite music app.
 * Adjust this if you move either project.
 */
const REACT_APP_DIR = join(
  ELECTROBUN_ROOT,
  "..",
  "Music App",
  "music-app-text-v2-webapp-supabase",
);

/** Where Vite writes its compiled output. */
const REACT_DIST_DIR = join(REACT_APP_DIR, "dist");

/**
 * Staging area inside the ElectronBun project.
 * Electrobun's `copy` config reads `views-dist/index.html` from here.
 */
const VIEWS_DIST_DIR = join(ELECTROBUN_ROOT, "views-dist");

// ---------------------------------------------------------------------------
// Step 1: Build the React + Vite frontend
// ---------------------------------------------------------------------------

console.log("\n📦 [1/2] Building React + Vite frontend...");
console.log(`   Source : ${REACT_APP_DIR}`);
console.log(`   Output : ${REACT_DIST_DIR}\n`);

const viteBuild = Bun.spawnSync(
  ["powershell", "-NoProfile", "-Command", "pnpm run build"],
  {
    cwd: REACT_APP_DIR,
    stdout: "inherit",
    stderr: "inherit",
  },
);

if (viteBuild.exitCode !== 0) {
  console.error("\n❌ Vite build failed. Fix the errors above, then retry.");
  process.exit(1);
}

if (!existsSync(REACT_DIST_DIR)) {
  console.error(`\n❌ Expected Vite output at "${REACT_DIST_DIR}" but it does not exist.`);
  process.exit(1);
}

console.log("✅ Vite build succeeded.");

// ---------------------------------------------------------------------------
// Step 2: Copy dist/ → views-dist/
// ---------------------------------------------------------------------------

console.log("\n📂 [2/2] Copying Vite output → views-dist/ ...");
console.log(`   From : ${REACT_DIST_DIR}`);
console.log(`   To   : ${VIEWS_DIST_DIR}`);

// Remove stale views-dist/ so no old hashed files linger.
if (existsSync(VIEWS_DIST_DIR)) {
  rmSync(VIEWS_DIST_DIR, { recursive: true, force: true });
}

cpSync(REACT_DIST_DIR, VIEWS_DIST_DIR, { recursive: true });

console.log("✅ Copied to views-dist/");
console.log("\n🎯 build:prep complete — ready for `electrobun build`.\n");
