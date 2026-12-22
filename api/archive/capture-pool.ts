import type { Subprocess } from "bun";
import type { ArchiveResult } from "@/api/archive/processor";
import { ArchiveFetchError } from "@/api/archive/public-fetch";

export interface CaptureRequest { url: string }
export type CaptureReply =
  | { type: "ready" }
  | { type: "done"; archive: ArchiveResult; rss: number }
  | { type: "failed"; message?: string; status?: number; rss: number };

interface Child {
  process: Subprocess;
  ready: PromiseWithResolvers<void>;
  job?: PromiseWithResolvers<ArchiveResult> & { timer: ReturnType<typeof setTimeout>; timedOut: boolean };
}

interface CapturePoolOptions {
  command?: string[];
  timeoutMs?: number;
  maxRssBytes?: number;
}

/**
 * Runs each capture in a separate process, because source pages can crash the
 * native CSS parser or hold a thread for minutes, and neither can be caught.
 */
export class CapturePool {
  private idle: Child[] = [];
  private children = new Set<Child>();
  private readonly command: string[];
  private readonly timeoutMs: number;
  private readonly maxRssBytes: number;

  constructor({
    command = [process.execPath, `${import.meta.dir}/capture-child.ts`],
    timeoutMs = 20_000,
    maxRssBytes = 400 * 1024 * 1024,
  }: CapturePoolOptions = {}) {
    this.command = command;
    this.timeoutMs = timeoutMs;
    this.maxRssBytes = maxRssBytes;
  }

  /** Start one child ahead of the first reader. Rejects when captures cannot run at all. */
  async warm(): Promise<void> {
    const child = this.idle[0] ?? this.spawn();
    await child.ready.promise;
    if (!child.job && !this.idle.includes(child)) this.idle.push(child);
  }

  async run(url: string): Promise<ArchiveResult> {
    const child = this.idle.pop() ?? this.spawn();
    const job = Object.assign(Promise.withResolvers<ArchiveResult>(), {
      timedOut: false,
      timer: setTimeout(() => {
        job.timedOut = true;
        child.process.kill("SIGKILL");
      }, this.timeoutMs),
    });
    child.job = job;
    child.ready.promise.then(() => child.process.send({ url } satisfies CaptureRequest)).catch(() => {
      child.process.kill("SIGKILL");
    });
    return job.promise;
  }

  close(): void {
    for (const child of this.children) child.process.kill("SIGKILL");
  }

  private spawn(): Child {
    const ready = Promise.withResolvers<void>();
    ready.promise.catch(() => {});
    const child: Child = {
      ready,
      process: Bun.spawn(this.command, {
        stdio: ["ignore", "inherit", "inherit"],
        serialization: "advanced",
        ipc: (message: CaptureReply) => this.receive(child, message),
        onExit: process => this.exited(child, process.signalCode),
      }),
    };
    this.children.add(child);
    return child;
  }

  private receive(child: Child, message: CaptureReply): void {
    if (message.type === "ready") return child.ready.resolve();
    const { job } = child;
    if (!job) return;
    clearTimeout(job.timer);
    child.job = undefined;
    if (job.timedOut || message.rss > this.maxRssBytes) child.process.kill("SIGKILL");
    else this.idle.push(child);
    if (message.type === "done") job.resolve(message.archive);
    else job.reject(message.message === undefined
      ? new Error("Capture failed")
      : new ArchiveFetchError(message.message, message.status));
  }

  private exited(child: Child, signal: Subprocess["signalCode"]): void {
    this.children.delete(child);
    this.idle = this.idle.filter(other => other !== child);
    child.ready.reject(new Error("Capture process exited before it was ready"));
    const { job } = child;
    if (!job) return;
    clearTimeout(job.timer);
    child.job = undefined;
    console.error("Capture process ended during a page:", signal, job.timedOut ? "(deadline)" : "");
    job.reject(job.timedOut
      ? new ArchiveFetchError("Archive processing timeout", 504)
      : signal === "SIGKILL"
        ? new ArchiveFetchError("Page needs too much memory", 413)
        : new ArchiveFetchError("Page could not be processed", 422));
  }
}
