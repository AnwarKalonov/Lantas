# Freebuff (vendored source)

- Upstream: https://github.com/CodebuffAI/freebuff
- Commit: 589ca11210a5f435c896ca5253678a82f3771177
- Licence: Apache License 2.0 (see LICENSE and NOTICE in this folder)

This folder is a copy of Freebuff's open-source agent source: the CLI
(`cli`), shared tool definitions (`common`), the agent runtime
(`packages/agent-runtime`, `packages/llm-providers`, `packages/code-map`),
the agent prompts (`agents`) and the SDK (`sdk`). Tests, snapshots and the
prebuilt ripgrep binaries under `sdk/vendor` are left out. None of this folder
is built by Lantas; it is kept as the reference and source of the code Lantas
reuses.

What Lantas takes from this source:

- `agents/base2/base2.ts`: the coding rules and implementation workflow from
  the base2 system prompt are copied, adapted to Lantas tool names, into
  `src/lib/freebuffPrompt.ts` and added to the coding system prompt in
  `src/lib/chat.ts`.
- `common/src/tools/params/tool/str-replace.ts` and `apply-patch.ts`: the
  exact-replacement and Codex-style patch contracts that Lantas's `edit` and
  `apply_patch` tools follow.

Freebuff's GitHub sign-in and cloud agents live in their hosted service and
are not part of this public repository. Lantas's own GitHub tools
(`src/lib/github.ts`, `src/lib/githubFlow.ts`, `github` tool actions) cover
that loop.

Attribution and the licence text are in `THIRD_PARTY_NOTICES.md`.
