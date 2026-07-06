/**
 * scripts/build-post.ts
 *
 * Step 3 of the production build pipeline — runs AFTER `electrobun build`.
 *
 * Why this step is necessary:
 *  Electrobun's `copy` config maps individual source files to bundle paths.
 *  It handled `views-dist/index.html` → `views/mainview/index.html`.
 *
 *  However, Vite outputs hashed asset files (e.g. `assets/index-a1b2c3.js`,
 *  `assets/index-d4e5f6.css`) whose names change on every build. These cannot
 *  be enumerated statically in electrobun.config.ts.
 *
 *  This script resolves that by copying the entire `views-dist/assets/` tree
 *  into the correct location inside the Electrobun release output directory
 *  after `electrobun build` has finished.
 *
 *  It also copies the React app's `public/` folder (favicon, manifests, etc.)
 *  into the same location.
 *
 * Run via: bun run build:post
 *          (automatically called by: bun run build)
 */

import { join } from "node:path";
import { existsSync, cpSync, mkdirSync, readdirSync } from "node:fs";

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

const VIEWS_DIST_DIR = join(ELECTROBUN_ROOT, "views-dist");
const BUILD_BASE_DIR = join(ELECTROBUN_ROOT, "build");

// ---------------------------------------------------------------------------
// Locate the Electrobun release output directory
// ---------------------------------------------------------------------------
// Electrobun names its output directories like:
//   build/release-win-x64/    (production build)
//   build/dev-win-x64/        (dev build)
//
// We look for a `release-` prefixed directory first, then fall back to any
// directory that exists so this script works across platforms.
// ---------------------------------------------------------------------------

if (!existsSync(BUILD_BASE_DIR)) {
  console.error(`\n❌ build/ directory not found at "${BUILD_BASE_DIR}".`);
  console.error("   Run `electrobun build` first (or `bun run build`).\n");
  process.exit(1);
}

const buildEntries = readdirSync(BUILD_BASE_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);

const releaseDir =
  buildEntries.find((d) => d.startsWith("release-")) ??
  buildEntries.find((d) => d.startsWith("dev-")) ??
  buildEntries[0];

if (!releaseDir) {
  console.error("\n❌ Could not locate an output directory inside build/.");
  process.exit(1);
}

const BUILD_OUTPUT = join(BUILD_BASE_DIR, releaseDir);
const MAINVIEW_OUT = join(BUILD_OUTPUT, "views", "mainview");

console.log(`\n🔧 post-processing Electrobun build output at: ${releaseDir}\n`);

// ---------------------------------------------------------------------------
// Copy assets/ → views/mainview/assets/
// ---------------------------------------------------------------------------
// Vite bundles all JS, CSS, fonts, and images into assets/ with content-
// hashed filenames. The index.html references them with relative paths like
// `./assets/index-abc.js`, which resolve correctly when both the HTML and
// the assets folder sit in the same views/mainview/ directory.
// ---------------------------------------------------------------------------

const ASSETS_SRC = join(VIEWS_DIST_DIR, "assets");
const ASSETS_DEST = join(MAINVIEW_OUT, "assets");

if (existsSync(ASSETS_SRC)) {
  if (!existsSync(ASSETS_DEST)) mkdirSync(ASSETS_DEST, { recursive: true });
  cpSync(ASSETS_SRC, ASSETS_DEST, { recursive: true });
  console.log("✅ assets/ copied to views/mainview/assets/");
} else {
  console.warn("⚠️  No assets/ directory found in views-dist/ — skipping.");
}

// ---------------------------------------------------------------------------
// Copy public/ → views/mainview/
// ---------------------------------------------------------------------------
// The React app's public/ folder contains static files that Vite copies
// verbatim to the root of the dist (e.g. favicon, robots.txt, manifest.json).
// We mirror this into views/mainview/ so views://mainview/music-note.png etc.
// resolve correctly.
// ---------------------------------------------------------------------------

const PUBLIC_SRC = join(REACT_APP_DIR, "public");

if (existsSync(PUBLIC_SRC)) {
  cpSync(PUBLIC_SRC, MAINVIEW_OUT, { recursive: true });
  console.log("✅ public/ copied to views/mainview/");
} else {
  console.warn("⚠️  No public/ directory found in React app — skipping.");
}

// ---------------------------------------------------------------------------
// Done
// ---------------------------------------------------------------------------

console.log(`\n🎉 Production build complete!`);
console.log(`   App bundle : ${BUILD_OUTPUT}`);
console.log(`   Views      : ${MAINVIEW_OUT}\n`);
