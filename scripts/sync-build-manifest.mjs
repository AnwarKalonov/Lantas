#!/usr/bin/env node
/**
 * Fill the real size and checksum of a published build into the download
 * manifests, so the developer page never guesses them.
 *
 *   node scripts/sync-build-manifest.mjs 1.16.0
 *
 * It reads the public release `dev-latest`, takes the assets whose names carry
 * the version, and writes their byte size and SHA-256 (GitHub publishes the
 * digest with each asset) into `lantas-download/public/build.json` and the
 * matching entry of `builds.json`. It also stamps the build time from the
 * release, not from this machine's clock.
 */

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const version = (process.argv[2] || "").trim();
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("Pass the version to fill, for example: node scripts/sync-build-manifest.mjs 1.16.0");
  process.exit(2);
}

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const publicDir = path.join(root, "lantas-download", "public");
const API = "https://api.github.com/repos/AnwarKalonov/Lantas/releases/tags/dev-latest";

// The platform key in the manifest for each file-name pattern.
const PLATFORMS = [
  ["macos", /-arm64\.dmg$/],
  ["macos-x64", /-x64\.dmg$/],
  ["windows", /-x64-setup\.exe$/],
  ["linux", /-amd64\.AppImage$/],
  ["linux-deb", /-amd64\.deb$/],
];

const response = await fetch(API, {
  headers: { accept: "application/vnd.github+json", "user-agent": "lantas-manifest" },
});
if (!response.ok) {
  console.error(`The release could not be read: ${response.status} ${response.statusText}`);
  process.exit(1);
}
const release = await response.json();
const assets = (release.assets ?? []).filter((asset) => asset.name.includes(version));
if (!assets.length) {
  console.error(`No ${version} assets in dev-latest yet. Run this again after the build uploads.`);
  process.exit(1);
}

const details = {};
for (const [key, pattern] of PLATFORMS) {
  const asset = assets.find((item) => pattern.test(item.name));
  if (!asset) {
    console.warn(`  ${key}: no ${version} asset yet`);
    continue;
  }
  details[key] = {
    file: asset.name,
    url: asset.browser_download_url,
    size: asset.size ?? null,
    sha256: asset.digest?.startsWith("sha256:") ? asset.digest.slice(7) : null,
  };
  console.log(`  ${key}: ${asset.name} · ${asset.size} bytes · ${details[key].sha256?.slice(0, 12) ?? "no digest"}…`);
}

// The release is reused for every build, so its own date is the first one ever
// published. The build time comes from the workflow run that made the assets.
let builtAt = release.published_at ?? new Date().toISOString();
try {
  const runs = await fetch(
    "https://api.github.com/repos/AnwarKalonov/Lantas/actions/workflows/desktop.yml/runs?per_page=1",
    { headers: { accept: "application/vnd.github+json", "user-agent": "lantas-manifest" } },
  ).then((answer) => answer.json());
  const run = runs.workflow_runs?.[0];
  if (run?.created_at) builtAt = run.created_at;
} catch {
  /* the release date is a rough but honest fallback */
}

function apply(entry) {
  entry.version = version;
  // The same manifest is reused for every cut; the title has to move with it.
  entry.label = `Lantas ${version} development build`;
  entry.builtAt = builtAt;
  for (const [key, info] of Object.entries(details)) {
    const platform = entry.platforms?.[key];
    if (!platform) continue;
    platform.file = info.file;
    platform.url = info.url;
    platform.size = info.size;
    platform.sha256 = info.sha256;
  }
  // The top-level fields describe the macOS build, which is the primary link.
  const mac = details.macos;
  if (mac) {
    entry.url = mac.url;
    entry.size = mac.size;
    entry.sha256 = mac.sha256;
  }
  return entry;
}

const buildPath = path.join(publicDir, "build.json");
const buildsPath = path.join(publicDir, "builds.json");

const live = apply(JSON.parse(await readFile(buildPath, "utf8")));
await writeFile(buildPath, `${JSON.stringify(live, null, 2)}\n`);

const archive = JSON.parse(await readFile(buildsPath, "utf8"));
const index = (archive.builds ?? []).findIndex((item) => item.version === version);
if (index >= 0) {
  archive.builds[index] = apply(archive.builds[index]);
  console.log(`  builds.json: entry ${index + 1} updated`);
} else {
  archive.builds = [live, ...(archive.builds ?? [])];
  console.log("  builds.json: entry added at the top");
}
await writeFile(buildsPath, `${JSON.stringify(archive, null, 2)}\n`);

console.log(`\n${version} written to build.json and builds.json, built ${builtAt}`);
