#!/usr/bin/env bun
// Verifies repo markdown relative links/anchors and CLAUDE.md -> AGENTS.md symlinks.
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const IGNORE_DIRS = new Set([".git", "node_modules", "dist", ".output", ".wxt", ".wrangler", "test-results"]);

function collectMarkdown(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectMarkdown(full, out);
    else if (entry.name.endsWith(".md")) out.push(full);
  }
  return out;
}

function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-");
}

function headingSlugs(markdown: string): Set<string> {
  const slugs = new Set<string>();
  const counts = new Map<string, number>();
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (!m) continue;
    const base = slugifyHeading(m[1]);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    slugs.add(seen === 0 ? base : `${base}-${seen}`);
  }
  return slugs;
}

const files = collectMarkdown(root);
const errors: string[] = [];
let linkCount = 0;
let symlinkCount = 0;
let docCount = 0;

for (const file of files) {
  const rel = relative(root, file);
  const stat = lstatSync(file);
  if (stat.isSymbolicLink()) {
    symlinkCount++;
    const target = readlinkSync(file);
    const resolved = resolve(dirname(file), target);
    if (!existsSync(resolved)) {
      errors.push(`${rel}: broken symlink -> ${target}`);
    }
    continue;
  }
  docCount++;
  const raw = readFileSync(file, "utf8");
  // Strip fenced code blocks and inline code before scanning links.
  const stripped = raw.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]+`/g, "");
  const linkRe = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  for (const match of stripped.matchAll(linkRe)) {
    const href = match[1];
    if (/^(https?:|mailto:|tel:|data:)/i.test(href)) continue;
    linkCount++;
    const [pathPart, hashPart] = href.split("#");
    const targetPath = pathPart ? resolve(dirname(file), pathPart) : file;
    if (!existsSync(targetPath)) {
      errors.push(`${rel}: broken link (${href})`);
      continue;
    }
    if (hashPart && targetPath.endsWith(".md")) {
      const slugs = headingSlugs(readFileSync(targetPath, "utf8"));
      if (!slugs.has(hashPart.toLowerCase())) {
        errors.push(`${rel}: broken anchor (${href})`);
      }
    }
  }
}

for (const dir of [root, join(root, "api")]) {
  const claude = join(dir, "CLAUDE.md");
  const rel = relative(root, claude);
  if (!existsSync(claude) || !lstatSync(claude).isSymbolicLink() || readlinkSync(claude) !== "AGENTS.md") {
    errors.push(`${rel}: must be a symlink to AGENTS.md`);
  }
}

function collectSources(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectSources(full, out);
    else if (/\.(?:ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

for (const dir of ["src", "henry-ink", "api", "extension"]) {
  for (const file of collectSources(join(root, dir))) {
    const text = readFileSync(file, "utf8");
    const rel = relative(root, file);
    if (/^\s*import\s+\*\s+as\b/m.test(text)) {
      errors.push(`${rel}: namespace import (import * as) is forbidden; use named imports`);
    }
    if ((rel.startsWith("api/arena/") || rel.startsWith("src/")) && /\bv3\/search\b/.test(text)) {
      errors.push(`${rel}: Are.na v3 search needs a Premium account; keep the public v2 search`);
    }
  }
}

if (errors.length > 0) {
  for (const err of errors) console.error(err);
  process.exit(1);
}

console.log(`docs-check ok: ${docCount} markdown files, ${linkCount} relative links, ${symlinkCount} symlinks`);
