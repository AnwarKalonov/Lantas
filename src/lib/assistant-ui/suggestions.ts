import { AuiConfig, Suggestions } from "@assistant-ui/react";

/**
 * guides/suggestions — starter prompts for an empty assistant-ui thread.
 *
 * `AuiConfig` and `Suggestions` are runtime resources from @assistant-ui/react;
 * they do not ship as a shadcn component. Pass the config to
 * `AssistantRuntimeProvider` (`config={...}`) or to `AuiProvider`, then render
 * `<ThreadPrimitive.Suggestions>` (or map `thread.suggestions` yourself) on the
 * welcome screen so the prompts disappear once the first message is sent.
 *
 * These prompts match what Lantas actually does on this Mac: files, code, the
 * web through the Lantas Browser, and the day's calendar and reminders.
 */
export const LANTAS_STARTER_PROMPTS: { title: string; label: string; prompt: string }[] = [
  {
    title: "Find a file",
    label: "by name or by what is inside it",
    prompt: "Find the file I worked on most recently and show it to me.",
  },
  {
    title: "Work on my code",
    label: "in the open project",
    prompt: "Explain the structure of the project I have open in Lantas.",
  },
  {
    title: "Search the web",
    label: "and summarize the best sources",
    prompt: "Search the web for the latest AI news and summarize the top sources.",
  },
  {
    title: "Plan my day",
    label: "from calendar and reminders",
    prompt: "Plan my day from my calendar and reminders.",
  },
  {
    title: "Write a document",
    label: "draft, edit or export a file",
    prompt: "Draft a one-page project brief and save it as a document.",
  },
  {
    title: "Organize my Mac",
    label: "sort Downloads into folders",
    prompt: "Help me organize my Downloads folder by file type.",
  },
];

/** Suggestions resource in the shape `AuiConfig` expects. */
export const lantasSuggestions = () => Suggestions(LANTAS_STARTER_PROMPTS);

/** Full config for `AssistantRuntimeProvider`: `AuiConfig({ suggestions })`. */
export const createLantasAssistantConfig = () =>
  AuiConfig({ suggestions: lantasSuggestions() });
