import { join } from "path";
import { homedir } from "os";

const mediaDir = join(homedir(), ".music_app_offline", "media_cache");

let activePort = 14444;

while (activePort < 14460) {
  try {
    Bun.serve({
      port: activePort,
      async fetch(req) {
        const url = new URL(req.url);
        const pathname = decodeURIComponent(url.pathname);
        
        // Safety check to prevent directory traversal
        if (pathname.includes("..") || pathname.includes("//")) {
          return new Response("Forbidden", { status: 403 });
        }
        
        const filePath = join(mediaDir, pathname);
        const file = Bun.file(filePath);
        
        if (!(await file.exists())) {
          return new Response("Not Found", { status: 404 });
        }
        
        // Resolve standard Content-Type based on extension
        const extension = pathname.split('.').pop()?.toLowerCase();
        let contentType = "application/octet-stream";
        if (extension === "mp4" || extension === "webm") {
          contentType = `video/${extension}`;
        } else if (extension === "mp3" || extension === "wav") {
          contentType = `audio/${extension}`;
        } else if (extension === "pdf") {
          contentType = "application/pdf";
        } else if (extension === "png" || extension === "jpg" || extension === "jpeg") {
          contentType = `image/${extension === "jpg" ? "jpeg" : extension}`;
        }

        return new Response(file, {
          headers: {
            "Content-Type": contentType,
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          }
        });
      }
    });
    console.log(`[MediaServer] Serving offline media from ${mediaDir} on port ${activePort}`);
    break;
  } catch (err) {
    console.log(`[MediaServer] Port ${activePort} in use, trying next port...`);
    activePort++;
  }
}

export const mediaServerPort = activePort;
