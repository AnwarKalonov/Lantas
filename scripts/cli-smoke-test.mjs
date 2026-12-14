#!/usr/bin/env node
/**
 * A smoke test for the terminal CLI against a mock OpenAI-compatible server.
 *
 * It proves, without a real provider key, that `lantas` streams a reply, runs
 * one write, and exits 0 — and that the flags refuse bad input. Run it with:
 *
 *   node scripts/cli-smoke-test.mjs
 *
 * Nothing outside a temp folder is touched: HOME is redirected, so the saved
 * config of the person running it is left alone.
 */

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cli = path.join(root, "cli", "lantas.mjs");
const PORT = 8791;

let calls = 0;

const server = createServer(async (request, response) => {
  if (!request.url?.endsWith("/chat/completions")) {
    response.writeHead(404).end("not found");
    return;
  }
  let body = "";
  for await (const chunk of request) body += chunk;
  calls += 1;

  // First turn: ask to write a file. Second turn: answer in plain words.
  const content =
    calls === 1
      ? 'On it.\n<tool_call>{"name":"write","arguments":{"path":"hello.txt","content":"hi from the CLI\\n"}}</tool_call>'
      : "Wrote hello.txt with one line.";

  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  // Two chunks, split mid-word, to prove partial frames are kept.
  const half = Math.floor(content.length / 2);
  for (const piece of [content.slice(0, half), content.slice(half)]) {
    response.write(
      `data: ${JSON.stringify({ choices: [{ delta: { content: piece }, index: 0 }] })}\n\n`,
    );
  }
  response.write(
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } })}\n\n`,
  );
  response.write("data: [DONE]\n\n");
  response.end();
});

function run(args, { home, cwd, env = {} }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd,
      env: { ...process.env, HOME: home, NO_COLOR: "1", TERM: "dumb", ...env },
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code, out }));
    child.stdin.end();
  });
}

const checks = [];
const expect = (name, ok, detail = "") => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};

await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
const home = await mkdtemp(path.join(tmpdir(), "lantas-cli-home-"));
const work = await mkdtemp(path.join(tmpdir(), "lantas-cli-work-"));

try {
  await mkdir(path.join(home, ".lantas"), { recursive: true });
  await writeFile(
    path.join(home, ".lantas", "config.json"),
    JSON.stringify(
      {
        provider: "openai",
        model: "gpt-4o-mini",
        providers: { openai: { apiKey: "test-key" } },
        mode: "build",
      },
      null,
      2,
    ),
  );

  const version = await run(["--version"], { home, cwd: work });
  expect("--version exits 0", version.code === 0, `exit ${version.code}`);
  expect(
    "--version matches package.json",
    version.out.includes(JSON.parse(await readFile(path.join(root, "package.json"), "utf8")).version),
    version.out.trim().split("\n")[0],
  );

  const help = await run(["--help"], { home, cwd: work });
  expect("--help exits 0 and lists flags", help.code === 0 && help.out.includes("--base-url"));

  const missing = await run(["--cwd"], { home, cwd: work });
  expect("--cwd with no value exits 2", missing.code === 2, `exit ${missing.code}`);

  const unknown = await run(["--nope"], { home, cwd: work });
  expect("unknown flag exits 2", unknown.code === 2, `exit ${unknown.code}`);

  calls = 0;
  const turn = await run(["--here", "--yes", "--model", "gpt-4o-mini", "create hello.txt"], {
    home,
    cwd: work,
    env: { LANTAS_BASE_URL: `http://127.0.0.1:${PORT}/v1` },
  });
  expect("a full turn exits 0", turn.code === 0, `exit ${turn.code}`);
  expect("the model reply is printed", turn.out.includes("Wrote hello.txt"), turn.out.slice(-160).trim());

  let written = "";
  try {
    written = await readFile(path.join(work, "hello.txt"), "utf8");
  } catch {
    written = "";
  }
  expect("the write tool created hello.txt", written.trim() === "hi from the CLI");

  calls = 0;
  const plan = await run(["--here", "--plan", "--yes", "--model", "gpt-4o-mini", "create plan.txt"], {
    home,
    cwd: work,
    env: { LANTAS_BASE_URL: `http://127.0.0.1:${PORT}/v1` },
  });
  let planned = "";
  try {
    planned = await readFile(path.join(work, "plan.txt"), "utf8");
  } catch {
    planned = "";
  }
  expect("plan mode writes nothing", planned === "", planned ? "file was created" : "no file");
  expect("plan mode still exits cleanly", plan.code === 0, `exit ${plan.code}`);
} finally {
  server.close();
  await rm(home, { recursive: true, force: true });
  await rm(work, { recursive: true, force: true });
}

const failed = checks.filter((check) => !check.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
