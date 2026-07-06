# Music App — Desktop

A native desktop application for the Music App, built with [Electrobun](https://blackboard.sh/electrobun/docs/) — Bun runtime + native WebView2 (Windows) / WKWebView (macOS).

The desktop app wraps the existing **React + Vite** frontend. No frontend code was rewritten — Electrobun loads the React app directly, either from the Vite dev server (dev) or the compiled bundle (production).

---

## Prerequisites

- [Bun](https://bun.sh) installed (`bun --version`)
- [pnpm](https://pnpm.io) installed (`pnpm --version`)
- Windows 10/11 with WebView2 runtime (ships with Windows 11; install from Microsoft for Windows 10)
- The React app at `E:\Projects\Music App\music-app-text-v2-webapp-supabase` must have its `node_modules` installed (`pnpm install` inside that directory)

---

## Project structure

```
E:\Projects\
  ElectronBun\                    ← This project (Electrobun shell)
    electrobun.config.ts          App metadata & build config
    package.json                  Scripts (dev / build)
    src\
      bun\
        index.ts                  Main process — creates the BrowserWindow
      mainview\                   Original demo files (unused by the React app)
    scripts\
      dev.ts                      Dev launcher — starts Vite + Electrobun together
      build-prep.ts               Build step 1 — Vite build + copy to views-dist/
      build-post.ts               Build step 3 — copy hashed assets to bundle output
      prebuild-windows.ts         Windows file-lock fixer (existing hook)
    views-dist\
      index.html                  Placeholder (replaced by Vite dist/ during prod build)

  Music App\
    music-app-text-v2-webapp-supabase\     ← React + Vite frontend (not modified structurally)
      vite.config.ts              Modified: added base: './' and cors: true
      src\
        App.tsx                   Modified: BrowserRouter → HashRouter
```

---

## Development

```powershell
cd E:\Projects\ElectronBun
bun run dev
```

This single command:
1. Starts the Vite HMR dev server at `http://localhost:5173` (inside the React app).
2. Waits 3 seconds for Vite to initialise.
3. Launches Electrobun in watch mode, opening a native desktop window that loads from `http://localhost:5173`.

**Result:** Full Hot Module Replacement — saving a `.tsx` or `.css` file instantly updates the desktop window.

> Tip: if you prefer two separate terminals:
> ```powershell
> # Terminal 1
> cd "E:\Projects\Music App\music-app-text-v2-webapp-supabase"
> pnpm dev
>
> # Terminal 2
> cd E:\Projects\ElectronBun
> $env:ELECTROBUN_ENV="development"; electrobun dev --watch
> ```

---

## Production build

```powershell
cd E:\Projects\ElectronBun
bun run build
```

This runs three sequential steps automatically:

| Step | Script | What it does |
|---|---|---|
| 1 | `build:prep` | Runs `pnpm build` in the React app → copies `dist/` to `views-dist/` |
| 2 | `electrobun build` | Bundles the Bun main process + packages `views-dist/index.html` |
| 3 | `build:post` | Copies hashed `assets/` + `public/` into the Electrobun release bundle |

Output is at `build\release-win-x64\` (Windows).

---

## What changed from the original React app

Only **two files** were modified — everything else is untouched:

| File | Change | Reason |
|---|---|---|
| `vite.config.ts` | Added `base: './'` | Electrobun's `views://` protocol requires relative asset paths |
| `vite.config.ts` | Added `cors: true` in `server` | Allows WebView2 to load assets from the Vite dev server |
| `src/App.tsx` | `BrowserRouter` → `HashRouter` | `views://` is a static protocol with no server to handle HTML5 history routes |

---

## Supabase integration (Phase B — future)

The current desktop app connects to **Firebase** (the existing backend).

To switch to the local Supabase backend (`E:\Projects\Supabase`):
1. Copy `E:\Projects\Supabase\src\config\supabase.ts` → React app `src/config/supabase.ts`
2. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to the React app `.env`
3. Replace `src/contexts/AuthContext.tsx` with a Supabase Auth version
4. Copy migrated service files from `E:\Projects\Supabase\src\services\` into the React app
5. `pnpm add @supabase/supabase-js` in the React app

---

## Learn more

- [Electrobun documentation](https://blackboard.sh/electrobun/docs/)
- [Electrobun GitHub](https://github.com/blackboardsh/electrobun)
- [Vite documentation](https://vite.dev)
