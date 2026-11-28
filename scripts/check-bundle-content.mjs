// Proves that the committed plugin bundle equals a fresh build.
//
// The check builds scripts/bundle.mjs into a temporary folder (BUNDLE_OUT_ROOT), then compares
// every fresh file with the file of the same path in plugin/bundle. In CI the working tree is a
// clean checkout, so the files on disk are the committed files. The check never writes the
// committed files. On a mismatch it prints the first differing file, the byte offset and the
// line, and exits 1. The temporary folder is removed in both outcomes.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// The committed bundle folder. It must match the default output of scripts/bundle.mjs.
const COMMITTED_DIR = join(REPO_ROOT, "plugin", "bundle");

function listFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(dir, full).split(sep).join("/"));
    }
  }
  walk(dir);
  return out.sort();
}

function firstDifference(a, b) {
  const limit = Math.min(a.length, b.length);
  let offset = 0;
  while (offset < limit && a[offset] === b[offset]) offset++;
  if (offset === limit && a.length === b.length) return null;
  const lineStart = offset === 0 ? 0 : a.lastIndexOf(0x0a, offset - 1) + 1;
  let line = 1;
  for (let i = 0; i < offset; i++) if (a[i] === 0x0a) line++;
  const lineEnd = a.indexOf(0x0a, offset) === -1 ? a.length : a.indexOf(0x0a, offset);
  return {
    offset,
    line,
    committedByte: offset < a.length ? a[offset].toString(16).padStart(2, "0") : "EOF",
    freshByte: offset < b.length ? b[offset].toString(16).padStart(2, "0") : "EOF",
    committedLine: a.subarray(lineStart, lineEnd).toString("utf8").slice(0, 200),
  };
}

function main() {
  const tmp = mkdtempSync(join(tmpdir(), "math-mcp-bundle-check-"));
  try {
    const freshRoot = join(tmp, "out");
    const build = spawnSync(process.execPath, [join(REPO_ROOT, "scripts", "bundle.mjs")], {
      cwd: REPO_ROOT,
      env: { ...process.env, BUNDLE_OUT_ROOT: freshRoot },
      stdio: "inherit",
    });
    if (build.status !== 0) {
      console.error(`bundle content check: the build failed (exit ${build.status}).`);
      return 1;
    }

    const freshDir = join(freshRoot, "bundle");
    const fresh = listFiles(freshDir);
    const committed = listFiles(COMMITTED_DIR);
    const label = (f) => `${COMMITTED_DIR.slice(REPO_ROOT.length + 1).split(sep).join("/")}/${f}`;

    const missing = fresh.filter((f) => !committed.includes(f));
    const extra = committed.filter((f) => !fresh.includes(f));
    if (missing.length || extra.length) {
      for (const f of missing) console.error(`MISMATCH file missing from the committed folder: ${label(f)}`);
      for (const f of extra) console.error(`MISMATCH committed file the build does not produce: ${label(f)}`);
      return 1;
    }

    for (const f of fresh) {
      const committedBytes = readFileSync(join(COMMITTED_DIR, f));
      const freshBytes = readFileSync(join(freshDir, f));
      const diff = firstDifference(committedBytes, freshBytes);
      if (diff) {
        console.error(`MISMATCH ${label(f)}: first difference at byte ${diff.offset} (line ${diff.line}).`);
        console.error(`  committed byte 0x${diff.committedByte}, fresh byte 0x${diff.freshByte}`);
        console.error(`  committed line: ${diff.committedLine}`);
        return 1;
      }
    }

    console.log(`bundle content check passed: ${fresh.length} file(s) in ${label("").slice(0, -1)} equal a fresh build.`);
    return 0;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

process.exitCode = main();
