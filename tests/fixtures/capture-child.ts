import { rewriteAssetUrlsInCSS } from "@/api/archive/processor";
import type { CaptureReply, CaptureRequest } from "@/api/archive/capture-pool";

const reply = (message: CaptureReply) => { process.send!(message); };

process.on("disconnect", () => process.exit());
process.on("message", ({ url }: CaptureRequest) => {
  const { pathname } = new URL(url);
  if (pathname === "/crash") rewriteAssetUrlsInCSS("a{".repeat(200_000), url, "https://api.henry.ink");
  if (pathname === "/hang") for (;;);
  if (pathname === "/memory") process.kill(process.pid, "SIGKILL");
  if (pathname === "/refused") return reply({ type: "failed", message: "Page not found", status: 404, rss: 1 });
  reply({
    type: "done", rss: pathname === "/bloated" ? 1e12 : 1,
    archive: { url, resolvedUrl: url, html: "", css: "", textContent: "", title: String(process.pid), htmlAttrs: {}, bodyAttrs: {} },
  });
});
reply({ type: "ready" });
