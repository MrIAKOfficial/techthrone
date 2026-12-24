import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Minimal .env loader for scripts (Node 20.9 has no process.loadEnvFile).
 * Loads .env.local then .env; never overrides variables already set.
 */
export function loadEnvFiles(files = [".env.local", ".env"]) {
  for (const file of files) {
    const path = resolve(process.cwd(), file);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    const re = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*("(?:\\.|[^"\\])*"|'[^']*'|[^\n#]*)/gm;
    for (const m of text.matchAll(re)) {
      const key = m[1]!;
      let value = (m[2] ?? "").trim();
      if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
      // Double-quoted values keep their \n escapes; env.ts converts them.
      else if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i !== -1) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq?.slice(name.length + 3);
}

export const flag = (name: string) => process.argv.includes(`--${name}`);
