import { ArchiveFetchError } from "@/api/archive/public-fetch";

/** Describes a failure without its message or fields, which can hold the address someone was reading. */
export function failureForLog(error: unknown): string {
  if (error instanceof ArchiveFetchError) return `${error.status} ${error.message}`;
  if (!(error instanceof Error)) return "unknown";
  const frames = error.stack?.split("\n").filter(line => /^\s+at /.test(line) && !/https?:/.test(line)) ?? [];
  return [error.name, ...frames.slice(0, 5)].join("\n");
}
