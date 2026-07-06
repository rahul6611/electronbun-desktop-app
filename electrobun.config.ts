import type { ElectrobunConfig } from "electrobun";

export default {
  app: {
    // Desktop app metadata — shown in the OS app switcher and title bar.
    name: "Music App",
    identifier: "com.musicapp.desktop",
    version: "1.0.0",
  },
  runtime: {
    exitOnLastWindowClosed: true,
  },
  build: {
    // Main process — the Bun side that creates windows and handles app lifecycle.
    bun: {
      entrypoint: "src/bun/index.ts",
    },
    //
    // NOTE: The `views` bundler entry is intentionally absent.
    //
    // In the original Electrobun demo, `views.mainview.entrypoint` told Electrobun
    // to bundle a plain TypeScript file as the webview script. For the Music App,
    // the entire frontend is a React + Vite application that Vite already bundles.
    // Re-bundling it through Electrobun would break JSX, CSS modules, and HMR.
    //
    // Production serving strategy:
    //   • `scripts/build-prep.ts` runs `pnpm build` in the React app directory,
    //     then copies the resulting `dist/` output into `views-dist/` here.
    //   • The `copy` entry below tells Electrobun to include `views-dist/index.html`
    //     in the bundle under `views/mainview/index.html`.
    //   • `scripts/build-post.ts` copies the hashed `assets/` folder (e.g.
    //     `assets/index-abc123.js`) into the Electrobun build output AFTER
    //     Electrobun runs — these files have dynamic names so they cannot be
    //     enumerated statically here.
    //   • In dev mode (`bun run dev`) the BrowserWindow points at the Vite dev
    //     server (http://localhost:5173) — this copy entry is never used.
    copy: {
      // `views-dist/index.html` is the React app's built entry point.
      // It is created by `scripts/build-prep.ts` before `electrobun build` runs.
      // A placeholder exists at this path so that `electrobun dev` never fails.
      "views-dist/index.html": "views/mainview/index.html",
    },
    mac: {
      bundleCEF: false,
    },
    linux: {
      bundleCEF: false,
    },
    win: {
      bundleCEF: false,
    },
  },
  scripts: {
    // Kills stale file-locking processes on Windows before each rebuild.
    // See scripts/prebuild-windows.ts for details.
    preBuild: "scripts/prebuild-windows.ts",
  },
} satisfies ElectrobunConfig;
