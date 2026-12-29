/**
 * assistant-ui element registry — one import point for the chat UI.
 *
 * Every component below is a props-only element from the assistant-ui
 * registry (MIT), except the `*.aui` ones, which read assistant-ui runtime
 * state (reasoning, file, model-selector, voice-conversation, attachment,
 * slash commands, MCP config) and must sit inside an AssistantRuntimeProvider.
 *
 * Styles: import "./assistant-ui.css" once (main.tsx) and keep
 * postcss.config.js (Tailwind v4 utilities for these components only).
 */

/* Props-only elements */
export { ApprovalCard, type ApprovalState } from "./elements/approval-card";
export { ArtifactCard } from "./elements/artifact-card";
export { CodeDiff, type DiffKind, type DiffLine } from "./elements/code-diff";
export { CommandPalette, type PaletteCommand } from "./elements/command-palette";
export { ContextBreakdown, type ContextSegment } from "./elements/context-breakdown";
export { DaySeparator, type DatedMessage } from "./elements/day-separator";
export {
  ElicitationForm,
  type ElicitationField,
  type ElicitationState,
} from "./elements/elicitation-form";
export { ErrorState, type ErrorStateProps } from "./elements/error-state";
export { FileTree, type FileTreeNode } from "./elements/file-tree";
export { GuardrailNotice } from "./elements/guardrail-notice";
export {
  AudioPlayer,
  VideoPlayer,
  type AudioPlayerProps,
  type VideoPlayerProps,
} from "./elements/media-player";
export {
  MessageActions,
  type MessageActionsProps,
  type Reaction,
} from "./elements/message-actions";
export { MessageBranches, type MessageBranchesProps } from "./elements/message-branches";
export {
  MessagePair,
  MessagePairReply,
  type MessagePairProps,
} from "./elements/message-pair";
export {
  OptionList,
  type OptionListOption,
  type OptionListProps,
} from "./elements/option-list";
export { PermissionGrant, type GrantScope } from "./elements/permission-grant";
export {
  QuestionFlow,
  type QuestionFlowProps,
  type QuestionFlowStep,
} from "./elements/question-flow";
export { ScrollAnchor, type ScrollAnchorMessage } from "./elements/scroll-anchor";
export { TodoList, type TodoItem, type TodoStatus } from "./elements/todo-list";
export {
  ToolTimeline,
  type TimelineStat,
  type TimelineStep,
  type ToolTimelineProps,
} from "./elements/tool-timeline";
export {
  VoiceConversation,
  type VoiceMode,
  type VoiceTurn,
} from "./elements/voice-conversation";
export { WebSearch, type WebSearchResult } from "./elements/web-search";

/* Markdown with LaTeX (guides/latex) */
export { MarkdownText } from "./elements/markdown-text";

/* Runtime-reading elements (*.aui) */
export {
  Reasoning,
  ReasoningGroup,
  ReasoningRoot,
  ReasoningTrigger,
  ReasoningContent,
  ReasoningText,
  ReasoningFade,
  reasoningVariants,
  type ReasoningRootProps,
} from "./elements/reasoning.aui";
export {
  File,
  FileRoot,
  FileIconDisplay,
  FileName,
  FileSize,
  FileDownload,
  FilePlayer,
  fileVariants,
  getMimeTypeIcon,
  getFileDataKind,
  getFileHref,
  getBase64Size,
  formatFileSize,
  type FileDataKind,
  type FileRootProps,
  type FilePlayerProps,
} from "./elements/file";
export { ModelSelector } from "./elements/model-selector.aui";
export {
  VoiceConversation as RuntimeVoiceConversation,
  useVoiceTranscript,
} from "./elements/voice-conversation.aui";
export {
  UserMessageAttachments,
  ComposerAttachments,
  ComposerAddAttachment,
} from "./elements/attachment.aui";
export { ComposerTriggerPopover } from "./elements/composer-trigger-popover.aui";
export { McpConfigDialog } from "./elements/mcp-config.aui";
