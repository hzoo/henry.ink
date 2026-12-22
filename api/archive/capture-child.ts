import { writeFileSync } from "node:fs";
import { renderArchive } from "@/api/archive/processor";
import { ArchiveFetchError } from "@/api/archive/public-fetch";
import type { CaptureReply, CaptureRequest } from "@/api/archive/capture-pool";

const reply = (message: CaptureReply) => { process.send!(message); };

// When memory runs out the kernel should end this process, never the API.
if (process.platform === "linux") {
  try { writeFileSync("/proc/self/oom_score_adj", "1000"); } catch { /* Best effort. */ }
}

process.on("disconnect", () => process.exit());
process.on("message", ({ url }: CaptureRequest) => {
  renderArchive(url).then(
    archive => reply({ type: "done", archive, rss: process.memoryUsage.rss() }),
    (error: unknown) => reply({
      type: "failed",
      ...(error instanceof ArchiveFetchError ? { message: error.message, status: error.status } : {}),
      rss: process.memoryUsage.rss(),
    }),
  );
});
reply({ type: "ready" });
