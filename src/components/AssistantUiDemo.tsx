/**
 * assistant-ui demo chat.
 *
 * One page that uses ALL 28 assistant-ui products Lantas installed, with the
 * real registry components and live state. Open it from the sidebar / header
 * ("UI demo") or from `?demo=ui`. Every product block carries a
 * `data-demo-product="<slug>"` attribute for jump links and screenshots.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import {
  CalendarDays,
  CreditCard,
  FileText,
  Globe,
  Pencil,
  Search,
  Sparkles,
  Terminal,
  Wrench,
} from "lucide-react";
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  CompositeAttachmentAdapter,
  MessagePrimitive,
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
  ThreadPrimitive,
  unstable_useSlashCommandAdapter,
  useLocalRuntime,
  type ChatModelAdapter,
  type LocalRuntimeOptions,
  type Unstable_SlashCommand,
} from "@assistant-ui/react";
import {
  ApprovalCard,
  ArtifactCard,
  CodeDiff,
  CommandPalette,
  ComposerAddAttachment,
  ComposerAttachments,
  ComposerTriggerPopover,
  ContextBreakdown,
  DaySeparator,
  ElicitationForm,
  ErrorState,
  FileDownload,
  FileIconDisplay,
  FileName,
  FilePlayer,
  FileRoot,
  FileSize,
  FileTree,
  GuardrailNotice,
  MarkdownText,
  McpConfigDialog,
  MessageActions,
  MessageBranches,
  MessagePair,
  OptionList,
  PermissionGrant,
  QuestionFlow,
  ReasoningContent,
  ReasoningRoot,
  ReasoningText,
  ReasoningTrigger,
  ScrollAnchor,
  TodoList,
  ToolTimeline,
  UserMessageAttachments,
  VoiceConversation,
  WebSearch,
  type ContextSegment,
  type DatedMessage,
  type ElicitationField,
  type ElicitationState,
  type FileTreeNode,
  type GrantScope,
  type PaletteCommand,
  type QuestionFlowStep,
  type Reaction,
  type TimelineStep,
  type VoiceMode,
  type VoiceTurn,
} from "./assistant-ui";
import {
  ModelSelectorContent,
  ModelSelectorRoot,
  ModelSelectorTrigger,
  type ModelOption,
} from "./assistant-ui/elements/model-selector";
import { LantasMcpProvider } from "../lib/assistant-ui/mcp";
import {
  LANTAS_STARTER_PROMPTS,
  createLantasAssistantConfig,
} from "../lib/assistant-ui/suggestions";
import "../styles-assistant-ui-demo.css";

/* --------------------------------------------------------------- registry */

const PRODUCTS = [
  { slug: "latex", label: "LaTeX" },
  { slug: "attachments", label: "Attachments" },
  { slug: "suggestions", label: "Suggestions" },
  { slug: "slash-commands", label: "Slash commands" },
  { slug: "approval-card", label: "Approval card" },
  { slug: "elicitation-form", label: "Elicitation form" },
  { slug: "user-managed-mcp", label: "User-managed MCP" },
  { slug: "guardrail-notice", label: "Guardrail notice" },
  { slug: "message-pair", label: "Message pair" },
  { slug: "message-branches", label: "Message branches" },
  { slug: "message-actions", label: "Message actions" },
  { slug: "error-state", label: "Error state" },
  { slug: "day-separator", label: "Day separator" },
  { slug: "tool-timeline", label: "Tool timeline" },
  { slug: "code-diff", label: "Code diff" },
  { slug: "file-tree", label: "File tree" },
  { slug: "permission-grant", label: "Permission grant" },
  { slug: "web-search", label: "Web search" },
  { slug: "question-flow", label: "Question flow" },
  { slug: "artifact-card", label: "Artifact card" },
  { slug: "todo-list", label: "Todo list" },
  { slug: "context-breakdown", label: "Context breakdown" },
  { slug: "command-palette", label: "Command palette" },
  { slug: "voice-conversation", label: "Voice conversation" },
  { slug: "scroll-anchor", label: "Scroll anchor" },
  { slug: "reasoning", label: "Reasoning" },
  { slug: "file", label: "File" },
  { slug: "model-selector", label: "Model selector" },
] as const;

type ProductSlug = (typeof PRODUCTS)[number]["slug"];

function DemoBlock({
  product,
  label,
  children,
  id,
}: {
  product: ProductSlug | "option-list";
  label: string;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section className="aud-block" id={id ?? `demo-${product}`} data-demo-product={product}>
      <div className="aud-block-head">
        <span className="aud-tag">{label}</span>
        <code className="aud-slug">{product}</code>
      </div>
      <div className="aud-block-body">{children}</div>
    </section>
  );
}

/* ------------------------------------------------------------- entry point */

export function AssistantUiDemo({ onClose }: { onClose?: () => void } = {}) {
  return <RuntimeProvider onClose={onClose} />;
}

/* Stable module-level runtime adapter and options: new objects on every render
 * would recreate the local runtime and can spin the provider. */
const DEMO_CHAT_MODEL: ChatModelAdapter = {
  async run({ messages }) {
    const lastUser = [...messages].reverse().find((message) => message.role === "user");
    const text = (lastUser?.content ?? [])
      .map((part) => (part.type === "text" ? part.text : ""))
      .join(" ")
      .trim();
    return {
      content: [
        {
          type: "text",
          text: text
            ? `Got it — “${text.slice(0, 120)}”. This reply comes from the demo local runtime, so the composer, attachments and slash commands work without a model provider.`
            : "The demo thread is ready.",
        },
      ],
    };
  },
};

const DEMO_ATTACHMENTS = new CompositeAttachmentAdapter([
  new SimpleImageAttachmentAdapter(),
  new SimpleTextAttachmentAdapter(),
]);

const DEMO_RUNTIME_OPTIONS: LocalRuntimeOptions = {
  initialMessages: [
    {
      id: "aud-rt-u1",
      role: "user",
      createdAt: new Date(2026, 11, 29, 9, 10),
      content: "Write the quadratic formula in LaTeX.",
    },
    {
      id: "aud-rt-a1",
      role: "assistant",
      createdAt: new Date(2026, 11, 29, 9, 10, 2),
      content:
        "Here it is, rendered by the assistant-ui MarkdownText with KaTeX: $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$. For $2x^2 + 3x - 2 = 0$ the roots are $x = \\frac{1}{2}$ and $x = -2$.",
    },
  ],
  adapters: { attachments: DEMO_ATTACHMENTS },
};

function RuntimeProvider({ onClose }: { onClose?: () => void }) {
  const runtime = useLocalRuntime(DEMO_CHAT_MODEL, DEMO_RUNTIME_OPTIONS);
  const config = useMemo(() => createLantasAssistantConfig(), []);

  return (
    <AssistantRuntimeProvider runtime={runtime} config={config}>
      <LantasMcpProvider>
        <DemoShell onClose={onClose} />
      </LantasMcpProvider>
    </AssistantRuntimeProvider>
  );
}

/* ------------------------------------------------------------------- shell */

function DemoShell({ onClose }: { onClose?: () => void }) {
  const jump = (slug: string) => {
    document.getElementById(`demo-${slug}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const used = PRODUCTS.length;

  return (
    <div className="aud-root">
      <header className="aud-top">
        <div className="aud-heading">
          <div className="aud-title-row">
            <h1 className="aud-title">assistant-ui demo</h1>
            <span className="aud-count">
              <span className="aud-count-dot" aria-hidden="true" />
              {used} / {used} used
            </span>
          </div>
          <p className="aud-subtitle">
            One demo chat that shows every assistant-ui product Lantas installed — including the
            contact and booking forms used in the AI chat and in the browser chat.
          </p>
        </div>
        {onClose ? (
          <button type="button" className="aud-close" onClick={onClose}>
            Back to chat
          </button>
        ) : null}
      </header>

      <nav className="aud-jump" aria-label="Jump to an assistant-ui product">
        {PRODUCTS.map((product) => (
          <button
            key={product.slug}
            type="button"
            className="aud-chip"
            onClick={() => jump(product.slug)}
          >
            {product.label}
          </button>
        ))}
      </nav>

      <div className="aud-scroll">
        <div className="aud-column">
          <div className="aud-intro">
            <div className="aud-msg-user">
              Book me a table at Luigi&apos;s Trattoria for two tomorrow at 7:30 pm — here are my
              contact details.
            </div>
            <div className="aud-msg-ai">
              I found a 7:30 pm table and checked the booking form. Every block below is a real
              assistant-ui element with live state — click the buttons, forms, pickers and composer
              to try them.
            </div>
          </div>

          <SuggestionsDemo />
          <DaySeparatorDemo />
          <MessagePairDemo />
          <MessageBranchesDemo />
          <MessageActionsDemo />
          <ReasoningDemo />
          <ToolTimelineDemo />
          <WebSearchDemo />
          <CodeDiffDemo />
          <FileTreeDemo />
          <ApprovalDemo />
          <PermissionDemo />
          <GuardrailDemo />
          <ErrorDemo />
          <ElicitationBlock />
          <QuestionFlowDemo />
          <OptionListDemo />
          <TodoDemo />
          <ArtifactDemo />
          <FileDemo />
          <ContextDemo />
          <ModelDemo />
          <VoiceDemo />
          <ScrollDemo />
          <PaletteDemo />
          <LatexDemo />
          <RuntimeDemo />
          <McpDemo />
          <BrowserChatDemo />
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- suggestions */

function SuggestionsDemo() {
  const [chosen, setChosen] = useState("");
  return (
    <DemoBlock product="suggestions" label="Suggested prompts">
      <p className="aud-note">
        Starter prompts from <code>LANTAS_STARTER_PROMPTS</code>, also registered with the runtime
        as <code>AuiConfig</code> / <code>Suggestions</code>.
      </p>
      <div className="aud-suggestions">
        {LANTAS_STARTER_PROMPTS.map((item) => (
          <button
            key={item.title}
            type="button"
            className="aud-suggestion"
            onClick={() => setChosen(`Would send: “${item.prompt}”`)}
          >
            <strong>{item.title}</strong>
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      {chosen ? <span className="aud-status">{chosen}</span> : null}
    </DemoBlock>
  );
}

/* ------------------------------------------------------------ day separator */

const DATED_MESSAGES: DatedMessage[] = [
  {
    id: "day-1",
    day: "Yesterday",
    time: "18:42",
    role: "user",
    text: "Can you find a pasta place for tomorrow evening?",
  },
  {
    id: "day-2",
    day: "Yesterday",
    time: "18:42",
    role: "assistant",
    text: "Luigi's Trattoria has a table for two at 7:30 pm. It is 4.8 stars and 10 minutes away.",
  },
  {
    id: "day-3",
    day: "Today",
    time: "09:10",
    role: "user",
    text: "Book it for two and add my contact details.",
  },
  {
    id: "day-4",
    day: "Today",
    time: "09:11",
    role: "assistant",
    text: "I need your name, email and phone to finish the booking. I've opened the form.",
  },
];

function DaySeparatorDemo() {
  return (
    <DemoBlock product="day-separator" label="Day separator">
      <DaySeparator messages={DATED_MESSAGES} />
    </DemoBlock>
  );
}

/* ------------------------------------------------------------- message pair */

function MessagePairDemo() {
  const words = useMemo(
    () =>
      "I found a table for two at Luigi's Trattoria tomorrow at 7:30 pm. I only need your contact details to confirm it.".split(
        " ",
      ),
    [],
  );
  const [visible, setVisible] = useState(words.length);
  const [streaming, setStreaming] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (!streaming) return;
    if (visible >= words.length) {
      setStreaming(false);
      return;
    }
    const id = window.setTimeout(() => setVisible((value) => Math.min(words.length, value + 2)), 90);
    return () => window.clearTimeout(id);
  }, [streaming, visible, words.length]);

  const replay = () => {
    setStatus("");
    setVisible(2);
    setStreaming(true);
  };

  return (
    <DemoBlock product="message-pair" label="Message pair">
      <MessagePair
        userMessage="Book a table at Luigi's for two, tomorrow at 7:30 pm."
        words={words}
        visibleWords={visible}
        streaming={streaming}
        onCopy={() => {
          void navigator.clipboard?.writeText(words.join(" ")).catch(() => undefined);
          setStatus("Copied the reply");
        }}
        onRegenerate={() => {
          replay();
          setStatus("Regenerating the reply…");
        }}
      />
      <div className="aud-controls">
        <button type="button" className="aud-btn" onClick={replay}>
          Replay typing
        </button>
        {status ? <span className="aud-status">{status}</span> : null}
      </div>
    </DemoBlock>
  );
}

/* --------------------------------------------------------- message branches */

const BRANCH_VARIANTS = [
  "Luigi's Trattoria has a 7:30 pm table for two. The menu is Tuscan and the rating is 4.8.",
  "I found two good options: Luigi's Trattoria at 7:30 pm and Osteria Nova at 8:00 pm. Luigi's is closer to you.",
  "Luigi's has a table at 7:30 pm and takes bookings online. Shall I fill in the booking form?",
];

function MessageBranchesDemo() {
  const [index, setIndex] = useState(1);
  return (
    <DemoBlock product="message-branches" label="Message branches">
      <MessageBranches variants={BRANCH_VARIANTS} index={index} onIndexChange={setIndex} />
    </DemoBlock>
  );
}

/* ---------------------------------------------------------- message actions */

function MessageActionsDemo() {
  const [copied, setCopied] = useState(false);
  const [reaction, setReaction] = useState<Reaction>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(id);
  }, [copied]);

  useEffect(() => {
    if (!regenerating) return;
    const id = window.setTimeout(() => {
      setRegenerating(false);
      setStatus("Reply regenerated");
    }, 1200);
    return () => window.clearTimeout(id);
  }, [regenerating]);

  return (
    <DemoBlock product="message-actions" label="Message actions">
      <p className="aud-note">
        The action row under an assistant reply: copy, thumbs up/down, regenerate and the more
        control.
      </p>
      <MessageActions
        copied={copied}
        reaction={reaction}
        regenerating={regenerating}
        onCopy={() => {
          setCopied(true);
          setStatus("Copied the booking summary");
        }}
        onReactionChange={(next) => {
          setReaction(next);
          setStatus(next === "up" ? "Marked helpful" : next === "down" ? "Marked not helpful" : "Reaction cleared");
        }}
        onRegenerate={() => {
          setRegenerating(true);
          setStatus("Regenerating the reply…");
        }}
        onMore={() => setStatus("More actions opened")}
      />
      {status ? <span className="aud-status">{status}</span> : null}
    </DemoBlock>
  );
}

/* ----------------------------------------------------------------- reasoning */

function ReasoningDemo() {
  const [live, setLive] = useState(false);
  return (
    <DemoBlock product="reasoning" label="Reasoning">
      <ReasoningRoot variant="outline" streaming={live} defaultOpen>
        <ReasoningTrigger
          active={live}
          {...(live ? {} : { duration: 4 })}
          label={live ? "Thinking" : "Thought process"}
        />
        <ReasoningContent>
          <ReasoningText>
            The user wants a table for two tomorrow at 7:30 pm. First check Luigi&apos;s
            availability, then confirm the booking form asks for name, email and phone. The
            browser chat can fill the form once the contact details arrive.
          </ReasoningText>
        </ReasoningContent>
      </ReasoningRoot>
      <div className="aud-controls">
        <button
          type="button"
          className={`aud-btn${live ? " is-active" : ""}`}
          onClick={() => setLive((value) => !value)}
        >
          {live ? "Thinking live…" : "Show live thinking"}
        </button>
      </div>
    </DemoBlock>
  );
}

/* -------------------------------------------------------------- tool timeline */

const TIMELINE_STEPS: TimelineStep[] = [
  { id: "search", verb: "Searched the web for pasta near you", chip: "web", icon: Search },
  { id: "open", verb: "Opened Luigi's Trattoria booking page", chip: "browser", icon: Globe },
  { id: "check", verb: "Checked table for 2 at 7:30 pm", chip: "calendar", icon: CalendarDays },
  { id: "form", verb: "Read the booking form fields", chip: "browser", icon: FileText },
  { id: "patch", verb: "Edited booking helper", chip: "src/lib/booking.ts", icon: Pencil },
];

function ToolTimelineDemo() {
  const [open, setOpen] = useState(true);
  return (
    <DemoBlock product="tool-timeline" label="Tool timeline">
      <ToolTimeline
        steps={TIMELINE_STEPS}
        visibleSteps={TIMELINE_STEPS.length}
        streaming={false}
        open={open}
        onOpenChange={setOpen}
        restingLabel="Worked for 6s · 5 steps"
        activeLabel="Working…"
        stats={[
          { file: "booking.ts", added: 12, removed: 3 },
          { file: "BookingForm.tsx", added: 34, removed: 0 },
        ]}
      />
      <span className="aud-status">Click the timeline line to fold or open the step list.</span>
    </DemoBlock>
  );
}

/* ---------------------------------------------------------------- web search */

const SEARCH_RESULTS = [
  { title: "Luigi's Trattoria — Book a table", domain: "luigis.example.com" },
  { title: "Luigi's Trattoria menu and prices", domain: "menus.example.com" },
  { title: "Best pasta places near downtown", domain: "eats.example.com" },
  { title: "Luigi's Trattoria reviews (4.8 ★)", domain: "reviews.example.com" },
];

function WebSearchDemo() {
  return (
    <DemoBlock product="web-search" label="Web search">
      <WebSearch
        query="Luigi's Trattoria table for two tomorrow 7:30 pm"
        results={SEARCH_RESULTS}
        visibleResults={SEARCH_RESULTS.length}
        searching={false}
        cycle={0}
      />
    </DemoBlock>
  );
}

/* ------------------------------------------------------------------ code diff */

function CodeDiffDemo() {
  return (
    <DemoBlock product="code-diff" label="Code diff">
      <CodeDiff
        filename="src/lib/booking.ts"
        additions={2}
        deletions={1}
        cycle={0}
        lines={[
          { kind: "context", text: "export function bookTable(form: BookingForm) {" },
          { kind: "removed", text: "  return fetch('/api/book', { body: JSON.stringify(form) });" },
          {
            kind: "added",
            text: "  if (!form.email || !form.phone) throw new Error('Contact details required');",
          },
          {
            kind: "added",
            text: "  return fetch('/api/book', { method: 'POST', body: JSON.stringify(form) });",
          },
          { kind: "context", text: "}" },
        ]}
      />
    </DemoBlock>
  );
}

/* ------------------------------------------------------------------ file tree */

const FILE_NODES: FileTreeNode[] = [
  { path: "src", name: "src", depth: 0, kind: "folder" },
  { path: "src/lib/booking.ts", name: "booking.ts", depth: 1, kind: "file", additions: 12, deletions: 3 },
  {
    path: "src/components/BookingForm.tsx",
    name: "BookingForm.tsx",
    depth: 1,
    kind: "file",
    additions: 34,
    deletions: 0,
  },
  { path: "docs", name: "docs", depth: 0, kind: "folder" },
  { path: "docs/booking-flow.md", name: "booking-flow.md", depth: 1, kind: "file", additions: 8, deletions: 0 },
];

function FileTreeDemo() {
  return (
    <DemoBlock product="file-tree" label="File tree">
      <FileTree
        nodes={FILE_NODES}
        visibleCount={FILE_NODES.length}
        totalAdditions={54}
        totalDeletions={3}
      />
    </DemoBlock>
  );
}

/* ------------------------------------------------------------- approval card */

function ApprovalDemo() {
  const [state, setState] = useState<"request" | "done" | "denied">("request");
  const [status, setStatus] = useState("Waiting for your decision.");
  return (
    <DemoBlock product="approval-card" label="Approval card">
      <ApprovalCard
        state={state}
        command="node scripts/book-table.mjs --date 2026-12-29 --time 19:30 --party 2"
        title="Run this command?"
        subtitle="Terminal · booking helper"
        description="Lantas will hold the table for two at Luigi's Trattoria tomorrow at 7:30 pm."
        details={[{ label: "Directory", value: "~/Projects/lantas-demo" }]}
        allowOnceLabel="Run command"
        alwaysAllowLabel="Always allow"
        denyLabel="Deny"
        onAllowOnce={() => {
          setState("done");
          setStatus("Approved once — the booking helper ran.");
        }}
        onAlwaysAllow={() => {
          setState("done");
          setStatus("Always allowed — saved as an allow rule.");
        }}
        onDeny={() => {
          setState("denied");
          setStatus("Denied — nothing ran.");
        }}
      />
      <div className="aud-controls">
        {state !== "request" ? (
          <button type="button" className="aud-btn" onClick={() => setState("request")}>
            Reset request
          </button>
        ) : null}
        <span className="aud-status">{status}</span>
      </div>
    </DemoBlock>
  );
}

/* ---------------------------------------------------------- permission grant */

function PermissionDemo() {
  const [scope, setScope] = useState<GrantScope | "pending">("pending");
  const [status, setStatus] = useState("Waiting for your decision.");
  return (
    <DemoBlock product="permission-grant" label="Permission grant">
      <PermissionGrant
        capability="Terminal commands"
        requester="Lantas"
        reach={[
          "Read and write files in your project folder",
          "Run local shell commands to confirm the booking",
          "Ask again before anything destructive",
        ]}
        scope={scope}
        onGrant={(next) => {
          setScope(next);
          setStatus(
            next === "session"
              ? "Granted for this session."
              : next === "always"
                ? "Granted always — change it in Settings → Permissions."
                : "Denied — the helper cannot run.",
          );
        }}
      />
      <div className="aud-controls">
        {scope !== "pending" ? (
          <button type="button" className="aud-btn" onClick={() => setScope("pending")}>
            Reset grant
          </button>
        ) : null}
        <span className="aud-status">{status}</span>
      </div>
    </DemoBlock>
  );
}

/* ---------------------------------------------------------- guardrail notice */

function GuardrailDemo() {
  const [picked, setPicked] = useState("");
  return (
    <DemoBlock product="guardrail-notice" label="Guardrail notice">
      <GuardrailNotice
        title="Payment blocked"
        explanation="Lantas does not store card numbers or pay for bookings on your behalf. Finish the payment yourself so your card stays private."
        policy="safety policy"
        alternatives={[
          "Open the payment page so I can pay myself",
          "Save the booking as a draft to finish later",
          "Ask the restaurant to hold the table without a card",
        ]}
        onPick={(alternative) => setPicked(`Chosen: ${alternative}`)}
      />
      {picked ? <span className="aud-status">{picked}</span> : null}
    </DemoBlock>
  );
}

/* ---------------------------------------------------------------- error state */

function ErrorDemo() {
  const [retrying, setRetrying] = useState(false);
  const [status, setStatus] = useState("The booking page timed out.");

  useEffect(() => {
    if (!retrying) return;
    const id = window.setTimeout(() => {
      setRetrying(false);
      setStatus("Retried — the booking page answered with 200 OK.");
    }, 1200);
    return () => window.clearTimeout(id);
  }, [retrying]);

  return (
    <DemoBlock product="error-state" label="Error state">
      <ErrorState
        title="The booking page did not respond"
        detail="The request timed out after 15 seconds. Your contact details are still here."
        retrying={retrying}
        onRetry={() => {
          setRetrying(true);
          setStatus("Retrying…");
        }}
      />
      <span className="aud-status">{status}</span>
    </DemoBlock>
  );
}

/* ----------------------------------------------------------- elicitation form */

function bookingFields(variant: "chat" | "browser"): ElicitationField[] {
  if (variant === "browser") {
    return [
      { name: "name", label: "Full name", value: "Anwar Kalonov", kind: "text", required: true },
      { name: "email", label: "Email", value: "anwar@example.com", kind: "text", required: true },
      { name: "phone", label: "Phone", value: "+1 512 555 0134", kind: "text", required: true },
      {
        name: "remember",
        label: "Save these details for next time",
        value: "true",
        kind: "toggle",
        required: false,
      },
    ];
  }
  return [
    { name: "name", label: "Full name", value: "Anwar Kalonov", kind: "text", required: true },
    { name: "email", label: "Email", value: "anwar@example.com", kind: "text", required: true },
    { name: "phone", label: "Phone", value: "+1 512 555 0134", kind: "text", required: true },
    {
      name: "party",
      label: "Party size",
      value: "2",
      kind: "choice",
      options: ["2", "3", "4", "6"],
      required: true,
    },
    { name: "highchair", label: "High chair needed", value: "false", kind: "toggle", required: false },
  ];
}

function ElicitationDemo({ variant }: { variant: "chat" | "browser" }) {
  const [fields, setFields] = useState<ElicitationField[]>(() => bookingFields(variant));
  const [state, setState] = useState<ElicitationState>("request");
  const [sent, setSent] = useState<string[]>([]);
  const server = variant === "browser" ? "luigis.example.com (browser chat)" : "luigis.example.com";

  return (
    <>
      <ElicitationForm
        server={server}
        message={
          variant === "browser"
            ? "I'll fill in this booking form for you. Check your contact details and send them to this page."
            : "Luigi's Trattoria needs your contact details to hold the table for two tomorrow at 7:30 pm."
        }
        fields={fields}
        state={state}
        onFieldChange={(name, value) =>
          setFields((current) =>
            current.map((field) => (field.name === name ? { ...field, value } : field)),
          )
        }
        onAccept={() => {
          setSent(
            fields.map(
              (field) =>
                `${field.label}: ${
                  field.kind === "toggle" ? (field.value === "true" ? "Yes" : "No") : field.value
                }`,
            ),
          );
          setState("accepted");
        }}
        onDecline={() => setState("declined")}
      />
      {state === "accepted" ? (
        <div className="aud-summary">
          <strong>Booking details received — sent to {server}</strong>
          {sent.map((line) => {
            const [label, ...rest] = line.split(": ");
            return (
              <div className="aud-summary-row" key={label}>
                <span>{label}</span>
                <span>{rest.join(": ")}</span>
              </div>
            );
          })}
        </div>
      ) : null}
      {state !== "request" ? (
        <div className="aud-controls">
          <button
            type="button"
            className="aud-btn"
            onClick={() => {
              setFields(bookingFields(variant));
              setSent([]);
              setState("request");
            }}
          >
            Reset form
          </button>
          <span className="aud-status">
            {state === "accepted" ? "Sent — editable again after reset." : "Declined — nothing was sent."}
          </span>
        </div>
      ) : null}
    </>
  );
}

function ElicitationBlock() {
  return (
    <DemoBlock product="elicitation-form" label="Elicitation form · AI chat">
      <p className="aud-note">
        Used when the assistant needs details it cannot guess — like contact info to book a table.
        Edit a field, press <strong>Send</strong> and the details appear below.
      </p>
      <ElicitationDemo variant="chat" />
    </DemoBlock>
  );
}

/* --------------------------------------------------------------- question flow */

const FLOW_STEPS: QuestionFlowStep[] = [
  {
    id: "time",
    question: "Which time works best?",
    description: "Luigi's has three tables left tomorrow evening.",
    options: [
      { id: "19:30", label: "7:30 pm", description: "Window table for two" },
      { id: "20:00", label: "8:00 pm", description: "Patio table for two" },
      { id: "20:30", label: "8:30 pm", description: "Indoor table for two" },
    ],
    selectionMode: "single",
  },
  {
    id: "area",
    question: "Where would you like to sit?",
    description: "Pick up to two.",
    options: [
      { id: "window", label: "Window" },
      { id: "patio", label: "Patio" },
      { id: "indoor", label: "Indoor" },
      { id: "counter", label: "Chef's counter" },
    ],
    selectionMode: "multiple",
    minSelections: 1,
    maxSelections: 2,
  },
];

function QuestionFlowDemo() {
  const [key, setKey] = useState(0);
  const [summary, setSummary] = useState("");
  return (
    <DemoBlock product="question-flow" label="Question flow">
      <QuestionFlow
        key={key}
        steps={FLOW_STEPS}
        completeLabel="Use these choices"
        onComplete={(answers) => {
          const parts = Object.entries(answers).map(([stepId, ids]) => {
            const step = FLOW_STEPS.find((item) => item.id === stepId);
            const labels = ids
              .map((id) => step?.options.find((option) => option.id === id)?.label ?? id)
              .join(", ");
            return `${step?.question ?? stepId} ${labels}`;
          });
          setSummary(parts.join(" · "));
        }}
      />
      <div className="aud-controls">
        <button
          type="button"
          className="aud-btn"
          onClick={() => {
            setKey((value) => value + 1);
            setSummary("");
          }}
        >
          Reset flow
        </button>
        {summary ? <span className="aud-status">{summary}</span> : null}
      </div>
    </DemoBlock>
  );
}

/* ----------------------------------------------------------------- option list */

const PAY_OPTIONS = [
  { id: "arrival", label: "Pay on arrival", description: "No card needed now." },
  { id: "link", label: "Send me a payment link", description: "The restaurant emails a secure link." },
  { id: "hold", label: "Just hold the table", description: "Confirm by phone tomorrow morning." },
];

function OptionListDemo() {
  const [key, setKey] = useState(0);
  const [summary, setSummary] = useState("");
  return (
    <DemoBlock product="option-list" label="Option list">
      <p className="aud-note">Single choice answers on pick; the receipt stays after the choice.</p>
      <OptionList
        key={key}
        options={PAY_OPTIONS}
        selectionMode="single"
        onConfirm={(ids) => {
          const picked = PAY_OPTIONS.find((option) => option.id === ids[0]);
          setSummary(`Chosen: ${picked?.label ?? ids[0]}`);
        }}
      />
      <div className="aud-controls">
        <button
          type="button"
          className="aud-btn"
          onClick={() => {
            setKey((value) => value + 1);
            setSummary("");
          }}
        >
          Reset options
        </button>
        {summary ? <span className="aud-status">{summary}</span> : null}
      </div>
    </DemoBlock>
  );
}

/* ------------------------------------------------------------------- todo list */

function TodoDemo() {
  return (
    <DemoBlock product="todo-list" label="Todo list">
      <TodoList
        title="Booking tasks"
        description="Steps Lantas is tracking for the Luigi's reservation."
        revision={4}
        maxVisible={6}
        items={[
          { id: "t1", text: "Search tables for two tomorrow", status: "done" },
          { id: "t2", text: "Collect contact details", status: "active", description: "Name, email and phone" },
          { id: "t3", text: "Submit the booking form", status: "pending" },
          { id: "t4", text: "Add a calendar reminder", status: "pending" },
          {
            id: "t5",
            text: "Pay the deposit",
            status: "cancelled",
            reason: "Blocked by safety policy",
          },
        ]}
      />
    </DemoBlock>
  );
}

/* ---------------------------------------------------------------- artifact card */

function ArtifactDemo() {
  const [opened, setOpened] = useState(false);
  return (
    <DemoBlock product="artifact-card" label="Artifact card">
      <ArtifactCard
        title="Booking-confirmation.pdf"
        meta="PDF · 48 KB · ready to download"
        role="button"
        tabIndex={0}
        style={{ cursor: "pointer" }}
        onClick={() => setOpened(true)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") setOpened(true);
        }}
      />
      {opened ? <span className="aud-status">Opened the booking confirmation preview</span> : null}
    </DemoBlock>
  );
}

/* ----------------------------------------------------------------------- file */

function makeToneWav(): string {
  const sampleRate = 8000;
  const seconds = 0.45;
  const samples = Math.floor(sampleRate * seconds);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, samples * 2, true);
  for (let index = 0; index < samples; index += 1) {
    const t = index / sampleRate;
    const fade = Math.min(1, Math.min(t * 14, (seconds - t) * 14));
    const value = Math.sin(2 * Math.PI * 440 * t) * 0.28 * fade;
    view.setInt16(44 + index * 2, Math.round(Math.max(-1, Math.min(1, value)) * 0x7fff), true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

function FileDemo() {
  const tone = useMemo(() => makeToneWav(), []);
  const pdf = useMemo(
    () =>
      `data:application/pdf;base64,${btoa(
        "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF",
      )}`,
    [],
  );
  const notes = useMemo(
    () =>
      `data:text/plain;charset=utf-8,${encodeURIComponent(
        "Luigi's Trattoria — booking notes\nTable for 2 · Tomorrow 7:30 pm\nContact: Anwar Kalonov · anwar@example.com",
      )}`,
    [],
  );
  return (
    <DemoBlock product="file" label="File">
      <p className="aud-note">
        Standalone file pieces: icon, name, size, secure download link and an inline audio player.
      </p>
      <div className="aud-file-row">
        <FileRoot variant="outline" size="default" className="aud-file-pill">
          <FileIconDisplay mimeType="application/pdf" />
          <FileName>Booking-confirmation.pdf</FileName>
          <FileSize bytes={49152} />
          <FileDownload data={pdf} mimeType="application/pdf" filename="Booking-confirmation.pdf" />
        </FileRoot>
        <FileRoot variant="muted" size="sm" className="aud-file-pill">
          <FileIconDisplay mimeType="text/plain" />
          <FileName>booking-notes.txt</FileName>
          <FileSize bytes={notes.length} />
          <FileDownload data={notes} mimeType="text/plain" filename="booking-notes.txt" />
        </FileRoot>
      </div>
      <FilePlayer
        className="aud-file-player"
        data={tone}
        mimeType="audio/wav"
        filename="voice-note.wav"
      />
    </DemoBlock>
  );
}

/* ------------------------------------------------------------- context breakdown */

const CONTEXT_SEGMENTS: ContextSegment[] = [
  { label: "Your messages", tokens: 840, tint: "demo-tint-1" },
  { label: "Replies", tokens: 1320, tint: "demo-tint-2" },
  { label: "Tools and thinking", tokens: 4100, tint: "demo-tint-3" },
  { label: "Files", tokens: 960, tint: "demo-tint-4" },
];

function ContextDemo() {
  return (
    <DemoBlock product="context-breakdown" label="Context breakdown">
      <ContextBreakdown segments={CONTEXT_SEGMENTS} limit={32_000} />
    </DemoBlock>
  );
}

/* --------------------------------------------------------------- model selector */

const DEMO_MODELS: ModelOption[] = [
  { id: "claude-opus-4-5", name: "Claude Opus 4.5", description: "Anthropic · strongest", efforts: true },
  { id: "gpt-5.2", name: "GPT-5.2", description: "OpenAI" },
  { id: "gemini-3-pro", name: "Gemini 3 Pro", description: "Google" },
  { id: "llama-4-local", name: "Llama 4 (local)", description: "On this Mac" },
];

function ModelDemo() {
  const [value, setValue] = useState("claude-opus-4-5");
  const [open, setOpen] = useState(false);
  const [effort, setEffort] = useState("medium");
  const selected = DEMO_MODELS.find((model) => model.id === value);
  return (
    <DemoBlock product="model-selector" label="Model selector">
      <div className="aud-controls">
        <ModelSelectorRoot
          models={DEMO_MODELS}
          value={value}
          onValueChange={setValue}
          effort={effort}
          onEffortChange={setEffort}
          open={open}
          onOpenChange={setOpen}
        >
          <ModelSelectorTrigger variant="outline" size="default" className="aud-model-trigger" />
          <ModelSelectorContent align="start" searchable />
        </ModelSelectorRoot>
        <span className="aud-status">
          Selected: {selected?.name ?? value}
          {selected?.efforts ? ` · effort: ${effort}` : ""}
        </span>
      </div>
    </DemoBlock>
  );
}

/* ------------------------------------------------------------------ voice */

const VOICE_TURNS: VoiceTurn[] = [
  { id: "vt1", role: "user", text: "Book Luigi's for two tomorrow at 7:30." },
  { id: "vt2", role: "assistant", text: "I'll need your phone number to confirm the table." },
];

function VoiceDemo() {
  const [mode, setMode] = useState<VoiceMode>("listening");
  const [muted, setMuted] = useState(false);
  const [amplitude, setAmplitude] = useState(0.55);
  const [status, setStatus] = useState("Tap the orb to interrupt while speaking.");
  return (
    <DemoBlock product="voice-conversation" label="Voice conversation">
      <VoiceConversation
        mode={mode}
        amplitude={amplitude}
        muted={muted}
        transcript={VOICE_TURNS}
        onToggleMute={() => setMuted((value) => !value)}
        onInterrupt={() => {
          setMode("listening");
          setStatus("Interrupted — listening again.");
        }}
        onEnd={() => setStatus("Call ended.")}
      />
      <div className="aud-controls">
        {(["listening", "thinking", "speaking"] as const).map((item) => (
          <button
            key={item}
            type="button"
            className={`aud-btn${mode === item ? " is-active" : ""}`}
            onClick={() => setMode(item)}
          >
            {item}
          </button>
        ))}
        <label className="aud-slider">
          Voice level
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={amplitude}
            onChange={(event) => setAmplitude(Number(event.target.value))}
          />
        </label>
        <span className="aud-status">{status}</span>
      </div>
    </DemoBlock>
  );
}

/* --------------------------------------------------------------- scroll anchor */

const SCROLL_MESSAGES = [
  { role: "user" as const, text: "Book Luigi's for two tomorrow." },
  { role: "assistant" as const, text: "Checking tables for 7:30 pm…" },
  { role: "assistant" as const, text: "Found one! Window table for two." },
  { role: "user" as const, text: "Great, use my saved details." },
  { role: "assistant" as const, text: "Filling in your name and email." },
  { role: "assistant" as const, text: "Phone number is missing — asking you now." },
  { role: "user" as const, text: "+1 512 555 0134" },
  { role: "assistant" as const, text: "Reservation confirmed for 7:30 pm." },
];

function ScrollDemo() {
  const [key, setKey] = useState(0);
  const [paused, setPaused] = useState(false);
  const [settled, setSettled] = useState(0);
  const handleSettled = useCallback(() => setSettled((count) => (count === 0 ? 1 : count)), []);
  return (
    <DemoBlock product="scroll-anchor" label="Scroll anchor">
      <ScrollAnchor
        key={key}
        messages={SCROLL_MESSAGES}
        paused={paused}
        onSettled={handleSettled}
      />
      <div className="aud-controls">
        <button
          type="button"
          className={`aud-btn${paused ? " is-active" : ""}`}
          onClick={() => setPaused((value) => !value)}
        >
          {paused ? "Resume feed" : "Pause feed"}
        </button>
        <button
          type="button"
          className="aud-btn"
          onClick={() => {
            setKey((value) => value + 1);
            setSettled(0);
          }}
        >
          Replay feed
        </button>
        <span className="aud-status">
          {settled > 0 ? "Settled on the newest message" : "Watch the feed follow new messages"}
        </span>
      </div>
    </DemoBlock>
  );
}

/* ----------------------------------------------------------- command palette */

const PALETTE_COMMANDS: PaletteCommand[] = [
  { id: "book", label: "Book a table at Luigi's", group: "Booking", keys: ["⌘", "B"] },
  { id: "contact", label: "Fill contact details", group: "Booking", keys: ["⌘", "K"] },
  { id: "latex", label: "Insert LaTeX formula", group: "Writing", keys: ["⌘", "L"] },
  { id: "mcp", label: "Manage MCP servers", group: "Settings", keys: ["⌘", "M"] },
  { id: "voice", label: "Start a voice call", group: "Voice", keys: ["⌘", "V"] },
  { id: "mcp-tools", label: "Refresh MCP tools", group: "Settings", keys: ["⌘", "R"] },
];

function PaletteDemo() {
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState(PALETTE_COMMANDS[0].id);
  const [ran, setRan] = useState("");
  return (
    <DemoBlock product="command-palette" label="Command palette">
      <CommandPalette
        commands={PALETTE_COMMANDS}
        query={query}
        activeId={activeId}
        onQueryChange={(next) => {
          setQuery(next);
          const first = PALETTE_COMMANDS.find((command) =>
            command.label.toLowerCase().includes(next.toLowerCase()),
          );
          if (first) setActiveId(first.id);
        }}
        onActiveChange={setActiveId}
        onRun={(id) => {
          const command = PALETTE_COMMANDS.find((item) => item.id === id);
          if (command) setRan(`Ran: ${command.label}`);
        }}
      />
      <span className="aud-status">{ran || "Type to filter, arrow keys move, Enter runs a command."}</span>
    </DemoBlock>
  );
}

/* ------------------------------------------------------------------- latex */

function LatexDemo() {
  const html = useMemo(
    () =>
      katex.renderToString("x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}", {
        displayMode: true,
        throwOnError: false,
      }),
    [],
  );
  return (
    <DemoBlock product="latex" label="LaTeX">
      <div className="aud-latex" dangerouslySetInnerHTML={{ __html: html }} />
      <p className="aud-note">
        The runtime thread below renders its math with the assistant-ui <code>MarkdownText</code>{" "}
        element (remark-math + rehype-katex).
      </p>
    </DemoBlock>
  );
}

/* ------------------------------------- runtime thread + attachments + slash */

const SLASH_ICON_MAP = { file: FileText, globe: Globe, calendar: CalendarDays };

function RuntimeMarkdownPart() {
  return <MarkdownText />;
}

function SlashPopover({ onRan }: { onRan: (label: string) => void }) {
  const commands = useMemo<readonly Unstable_SlashCommand[]>(
    () => [
      {
        id: "summarize",
        label: "Summarize",
        description: "Summarize the thread so far",
        icon: "file",
        execute: () => onRan("Summarize"),
      },
      {
        id: "translate",
        label: "Translate",
        description: "Translate the last reply",
        icon: "globe",
        execute: () => onRan("Translate"),
      },
      {
        id: "book",
        label: "Book a table",
        description: "Fill in the booking details",
        icon: "calendar",
        execute: () => onRan("Book a table"),
      },
    ],
    [onRan],
  );
  const slash = unstable_useSlashCommandAdapter({
    commands,
    removeOnExecute: true,
    iconMap: SLASH_ICON_MAP,
    fallbackIcon: Sparkles,
  });
  return <ComposerTriggerPopover char="/" {...slash} />;
}

function RuntimeDemo() {
  const [slashRan, setSlashRan] = useState("");
  const handleSlashRan = useCallback((label: string) => setSlashRan(`${label} command ran`), []);
  return (
    <DemoBlock product="attachments" label="Attachments · runtime composer">
      <p className="aud-note">
        A real <code>AssistantRuntimeProvider</code> with <code>useLocalRuntime</code>. The plus
        button adds an attachment to the composer, and the thread renders LaTeX through{" "}
        <code>MarkdownText</code>. Send a message to get a demo reply.
      </p>
      <div className="aud-runtime">
        <div className="aud-runtime-head">
          <span className="aud-runtime-dot" aria-hidden="true" />
          Local runtime · {DEMO_MODELS[0].name}
        </div>
        <div className="aud-runtime-log">
          <ThreadPrimitive.Messages>
            {({ message }) => (
              <MessagePrimitive.Root className={`aud-rt-msg is-${message.role}`}>
                {message.role === "user" ? <UserMessageAttachments /> : null}
                <MessagePrimitive.Parts components={{ Text: RuntimeMarkdownPart }} />
              </MessagePrimitive.Root>
            )}
          </ThreadPrimitive.Messages>
        </div>
        <ComposerPrimitive.TriggerPopoverRoot>
          <ComposerPrimitive.Root className="aud-composer">
            <ComposerAttachments />
            <div className="aud-composer-row">
              <ComposerAddAttachment />
              <ComposerPrimitive.Input
                className="aud-composer-input"
                placeholder="Type / for slash commands, or attach a file…"
              />
              <ComposerPrimitive.Send className="aud-send">Send</ComposerPrimitive.Send>
            </div>
            <SlashPopover onRan={handleSlashRan} />
          </ComposerPrimitive.Root>
        </ComposerPrimitive.TriggerPopoverRoot>
        <div
          className="aud-slash-note"
          id="demo-slash-commands"
          data-demo-product="slash-commands"
        >
          <span className="aud-tag">Slash commands</span>
          <span>
            Type <code>/</code> in the composer above, then pick <strong>Summarize</strong>,{" "}
            <strong>Translate</strong> or <strong>Book a table</strong>.
          </span>
          <code>slash-commands</code>
          {slashRan ? <span className="aud-status">{slashRan}</span> : null}
        </div>
      </div>
    </DemoBlock>
  );
}

/* ------------------------------------------------------------ user MCP */

function McpDemo() {
  return (
    <DemoBlock product="user-managed-mcp" label="User-managed MCP servers">
      <p className="aud-note">
        The assistant-ui MCP manager is mounted with <code>LantasMcpProvider</code> above. Open the
        dialog to add a Streamable HTTP server; it is stored locally in this browser.
      </p>
      <McpConfigDialog />
    </DemoBlock>
  );
}

/* ---------------------------------------------------------------- browser chat */

function BrowserChatDemo() {
  return (
    <section
      className="aud-block"
      id="demo-elicitation-form-browser"
      data-demo-product="elicitation-form-browser"
    >
      <div className="aud-block-head">
        <span className="aud-tag">Elicitation form · browser chat</span>
        <code className="aud-slug">elicitation-form · browser</code>
      </div>
      <div className="aud-block-body">
        <p className="aud-note">
          The same contact form inside Lantas Browser&apos;s AI rail. When the page needs details
          to book or fill something in, the assistant asks here and writes them into the form.
        </p>
        <div className="aud-browser">
          <div className="aud-browser-bar">
            <span className="aud-browser-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className="aud-browser-url">https://luigis.example.com/book</span>
          </div>
          <div className="aud-browser-page">
            <p className="aud-browser-kicker">Reservations</p>
            <h3 className="aud-browser-title">Luigi&apos;s Trattoria</h3>
            <p className="aud-browser-copy">
              Book a table for two. Tell us who is coming and we will hold it for 15 minutes.
            </p>
            <div className="aud-mock-field">
              <span>Date</span>
              <strong>Tue, Dec 29</strong>
            </div>
            <div className="aud-mock-field">
              <span>Time</span>
              <strong>7:30 pm</strong>
            </div>
            <div className="aud-mock-field">
              <span>Guests</span>
              <strong>2</strong>
            </div>
            <div className="aud-mock-field">
              <span>Name</span>
              <strong>Anwar Kalonov</strong>
            </div>
            <div className="aud-mock-field">
              <span>Email</span>
              <strong>anwar@example.com</strong>
            </div>
            <button type="button" className="aud-browser-book">
              Confirm booking
            </button>
          </div>
          <aside className="aud-browser-ai">
            <div className="aud-ai-head">
              <i aria-hidden="true" />
              Lantas · This page
            </div>
            <div className="aud-ai-msg is-user">Book this table for me with my details.</div>
            <div className="aud-ai-msg is-ai">
              I can fill the form. Check your contact info and send it to this page.
            </div>
            <ElicitationDemo variant="browser" />
          </aside>
        </div>
      </div>
    </section>
  );
}
