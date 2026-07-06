import { BrowserWindow, defineElectrobunRPC } from "electrobun/bun";
import { initDb } from "./sqlite/db";
import * as db from "./sqlite/db";
import * as supabaseService from "./services/supabaseService";
import { rpcHandlers } from "./ipc/dbHandlers";
import { syncEngine } from "./sync/syncEngine";
import "./services/mediaServer";

// Initialize SQLite Database tables and indexes
initDb();

// Automatically restore user session if cached locally in SQLite on startup
try {
  const session = db.queryOne("SELECT * FROM sessions LIMIT 1");
  if (session) {
    const sessionData = JSON.parse(session.session_data);
    supabaseService.setSupabaseSession(sessionData.access_token, sessionData.refresh_token)
      .then(() => {
        console.log("[Main] User session successfully restored on startup.");
        syncEngine.start();
      })
      .catch(err => {
        console.error("[Main] Failed to restore user session on startup:", err);
        syncEngine.start();
      });
  } else {
    console.log("[Main] No cached user session found on startup.");
    syncEngine.start();
  }
} catch (error) {
  console.error("[Main] Error during session restoration on startup:", error);
  syncEngine.start();
}

import type { AppRPCSchema } from "../shared/rpcSchema";

// Setup RPC configuration for the main Bun process
const rpc = defineElectrobunRPC<AppRPCSchema, "bun">("bun", {
  maxRequestTime: Infinity,
  handlers: {
    requests: rpcHandlers,
  },
});

const isDev = process.env["ELECTROBUN_ENV"] === "development";

const url = isDev
  ? "http://localhost:5173"        // Vite dev server with HMR
  : "views://mainview/index.html"; // Bundled production output

const mainWindow = new BrowserWindow<typeof rpc>({
  title: "Music App",
  url,
  frame: {
    width: 1280,
    height: 800,
    x: 100,
    y: 80,
  },
  rpc, // Bind custom RPC to BrowserWindow webview
});

console.log(
  `Music App started in ${isDev ? "DEVELOPMENT" : "PRODUCTION"} mode.`,
  `Window id: ${mainWindow.id}`,
  `URL: ${url}`,
);

// Listen to Sync Engine events and broadcast status changes to the webview
syncEngine.onStatusChanged((status) => {
  try {
    if (mainWindow && mainWindow.webview && mainWindow.webview.rpc) {
      mainWindow.webview.rpc.send.syncStatusChanged(status);
    }
  } catch (err) {
    // Gracefully handle cases where the webview websocket isn't fully connected yet
  }
});

// Listen to Sync Engine database change events and forward them to the webview
syncEngine.onDatabaseChanged((table) => {
  try {
    if (mainWindow && mainWindow.webview && mainWindow.webview.rpc) {
      mainWindow.webview.rpc.send.localDatabaseChanged({ table });
    }
  } catch (err) {
    // Gracefully handle cases where the webview websocket isn't fully connected yet
  }
});
