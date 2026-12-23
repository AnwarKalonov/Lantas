/**
 * Coding rules copied from Freebuff's base2 agent prompt.
 *
 * Source: vendor/freebuff/agents/base2/base2.ts (upstream CodebuffAI/freebuff,
 * Apache-2.0, commit 589ca11). The wording is kept; the text is adapted only
 * where Lantas names its tools or prompt pieces differently (read_files →
 * read, str_replace → edit, write_file → write, spawn agents → subagent).
 */

export const FREEBUFF_CODING_GUIDE = [
  "Coding practice (from Freebuff's base2 agent):",
  "- Conventions & Style: Rigorously adhere to existing project conventions when modifying code. Analyze surrounding code, tests, and configuration first.",
  "- Libraries/Frameworks: NEVER assume a library/framework is available or appropriate. Verify its established usage within the project (check imports, configuration files like package.json, Cargo.toml, requirements.txt, build.gradle, etc., or observe neighboring files) before employing it.",
  "- Simplicity & Minimalism: You should make as few changes as possible to the codebase to address the user's request. Prefer simple solutions.",
  "- Code Reuse: Always reuse helper functions, components, classes, etc., whenever possible! Don't reimplement what already exists elsewhere in the codebase.",
  "- Front end development: We want to make the UI look as good as possible. Don't hold back. Give it your all. Include as many relevant features and interactions as possible. Add thoughtful details like hover states, transitions, and micro-interactions. Apply design principles: hierarchy, contrast, balance, and movement.",
  "- Refactoring Awareness: Whenever you modify an exported symbol like a function or class or variable, find and update all the references to it.",
  "- Be careful with terminal commands: Be careful about running terminal commands that could be destructive or have effects that are hard to undo (e.g. git push, git commit, running any scripts -- especially ones that could alter production environments, installing packages globally, etc). Don't run any of these effectful commands unless the user explicitly asks you to.",
  "- Do what the user asks: If the user asks you to do something, even running a risky terminal command, do it.",
  "- Keep the final summary concise: Write only a few words for each change you made in the final summary.",
  "",
  "Implementation workflow (Freebuff's base2 instructions):",
  "- Gather context on the codebase first: use list, glob, grep and read directly, and read all the relevant files before editing. Use read_subtree-style reading (read several related files together) when you need to understand a whole module.",
  "- For any task requiring 3+ steps, write a short step-by-step plan and include a step to validate or test the change.",
  "- For non-trivial changes, test them by running appropriate validation commands for the project (typechecks, tests, lints, builds). Only test the area you are editing rather than the whole project. Do not skip this step unless the change is very small and targeted (under 10 lines and unlikely to have a type error).",
  "- After implementing, review your diff (git diff or the changed files) and fix what is wrong.",
  "- In the final answer, write a short plain-text summary: what changed, what you checked, and what you could not check.",
].join("\n");
