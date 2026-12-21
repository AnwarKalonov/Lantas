import type { WorkspaceFile } from "./types";

/**
 * Project understanding without an extra model call.
 *
 * Freebuff maps the project before it edits. Lantas already lists workspace
 * paths; this adds the two things a coding agent looks for first: the project's
 * own instruction file (AGENTS.md and friends) and a short profile of the
 * stack, scripts and check commands.
 */

const RULE_FILES = ["AGENTS.md", "LANTAS.md", "CLAUDE.md", ".cursorrules"];
const RULE_LIMIT = 6_000;

function textFiles(files: WorkspaceFile[]): WorkspaceFile[] {
  return files.filter((file) => !file.dir && typeof file.text === "string" && file.text.trim());
}

function depth(file: WorkspaceFile): number {
  return (file.relative ?? file.path).split("/").filter(Boolean).length;
}

/** Root-most instruction file in the workspace, with its text capped. */
export function projectRules(files: WorkspaceFile[]): string {
  const real = textFiles(files);
  for (const name of RULE_FILES) {
    const matches = real
      .filter((file) => {
        const path = (file.relative ?? file.path).replace(/\\/g, "/");
        return path === name || path.endsWith(`/${name}`) || file.name === name;
      })
      .sort((a, b) => depth(a) - depth(b));
    const hit = matches[0];
    if (!hit) continue;
    const body = hit.text.trim();
    const clipped = body.length > RULE_LIMIT ? `${body.slice(0, RULE_LIMIT)}\n… (truncated)` : body;
    return `\n\nProject instructions from ${hit.name}. Follow them; the user's request comes first.\n<project_rules file="${hit.name}">\n${clipped}\n</project_rules>`;
  }
  return "";
}

const FRAMEWORKS: Array<[string, string]> = [
  ["next", "Next.js"],
  ["react", "React"],
  ["vue", "Vue"],
  ["svelte", "Svelte"],
  ["vite", "Vite"],
  ["@tauri-apps/api", "Tauri"],
  ["electron", "Electron"],
  ["astro", "Astro"],
  ["tailwindcss", "Tailwind CSS"],
  ["express", "Express"],
  ["hono", "Hono"],
  ["react-native", "React Native"],
  ["expo", "Expo"],
  ["solid-js", "Solid"],
  ["angular", "Angular"],
  ["@nestjs/core", "NestJS"],
  ["drizzle-orm", "Drizzle"],
  ["prisma", "Prisma"],
];

const LANG_BY_EXT: Record<string, string> = {
  ts: "TypeScript",
  tsx: "TypeScript",
  mts: "TypeScript",
  js: "JavaScript",
  jsx: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  py: "Python",
  rs: "Rust",
  go: "Go",
  swift: "Swift",
  kt: "Kotlin",
  java: "Java",
  rb: "Ruby",
  php: "PHP",
  cs: "C#",
  c: "C",
  h: "C",
  cpp: "C++",
  cc: "C++",
  css: "CSS",
  scss: "CSS",
  html: "HTML",
  ex: "Elixir",
  exs: "Elixir",
  dart: "Dart",
  lua: "Lua",
  sh: "Shell",
};

function packageManager(files: WorkspaceFile[]): string {
  const names = new Set(files.map((file) => file.name));
  if (names.has("bun.lock") || names.has("bun.lockb")) return "bun";
  if (names.has("pnpm-lock.yaml")) return "pnpm";
  if (names.has("yarn.lock")) return "yarn";
  return "npm";
}

function rootPackage(files: WorkspaceFile[]): Record<string, unknown> | null {
  const candidates = textFiles(files)
    .filter((file) => file.name === "package.json" || file.path === "package.json")
    .sort((a, b) => depth(a) - depth(b));
  for (const file of candidates) {
    try {
      const parsed = JSON.parse(file.text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      /* an invalid package.json is not a profile */
    }
  }
  return null;
}

/** A compact project profile: stack, languages and the commands that check it. */
export function projectProfile(files: WorkspaceFile[]): string {
  const real = textFiles(files);
  if (!real.length) return "";
  const lines: string[] = [];
  const pkg = rootPackage(files);
  const pm = packageManager(files);

  if (pkg) {
    const deps = {
      ...((pkg.dependencies as Record<string, string> | undefined) ?? {}),
      ...((pkg.devDependencies as Record<string, string> | undefined) ?? {}),
    };
    const stack = FRAMEWORKS.filter(([key]) => key in deps).map(([, label]) => label);
    if (stack.length) lines.push(`Stack: ${stack.slice(0, 8).join(", ")}`);
    const scripts = (pkg.scripts as Record<string, string> | undefined) ?? {};
    const hints: string[] = [];
    for (const key of ["typecheck", "check", "lint", "test", "build", "dev"]) {
      if (typeof scripts[key] === "string") {
        hints.push(`${key}: ${pm === "npm" ? `npm run ${key}` : `${pm} run ${key}`}`);
      }
    }
    if (hints.length) lines.push(`Scripts: ${hints.join(" | ")}`);
    if (typeof pkg.packageManager === "string") lines.push(`Package manager: ${pkg.packageManager}`);
    else lines.push(`Package manager: ${pm}`);
  } else {
    const names = new Set(real.map((file) => file.name));
    const ecosystems: string[] = [];
    if (names.has("pyproject.toml") || names.has("requirements.txt")) ecosystems.push("Python");
    if (names.has("Cargo.toml")) ecosystems.push("Rust");
    if (names.has("go.mod")) ecosystems.push("Go");
    if (names.has("Package.swift")) ecosystems.push("Swift");
    if (names.has("Gemfile")) ecosystems.push("Ruby");
    if (names.has("pom.xml") || names.has("build.gradle") || names.has("build.gradle.kts")) ecosystems.push("JVM");
    if (ecosystems.length) lines.push(`Project: ${ecosystems.join(", ")}`);
  }

  const counts = new Map<string, number>();
  for (const file of real) {
    const name = file.name || file.path.split("/").pop() || "";
    const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
    const language = LANG_BY_EXT[ext];
    if (language) counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  const languages = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name, count]) => `${name} (${count})`);
  if (languages.length) lines.push(`Languages by files: ${languages.join(", ")}`);

  const manifests = real
    .filter((file) => /(^|\/)(README\.(md|mdx)|package\.json|pyproject\.toml|Cargo\.toml|go\.mod|Makefile)$/.test(file.path))
    .sort((a, b) => depth(a) - depth(b))
    .slice(0, 4)
    .map((file) => file.path);
  if (manifests.length) lines.push(`Start with: ${manifests.join(", ")}`);

  if (!lines.length) return "";
  return `\n\nProject profile. It is inferred from file names and manifests; read the files to confirm before relying on it.\n<project_profile>\n${lines.join("\n")}\n</project_profile>`;
}
