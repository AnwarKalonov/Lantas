import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Brain,
  Camera,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  GitBranch,
  Globe,
  Menu,
  MessageSquare,
  Monitor,
  Music,
  Plug,
  Plus,
  Search,
  Smartphone,
  Volume2,
  Wrench,
} from "lucide-react-native";
import { isConfigured, prettyModel } from "../lib/providers";
import { useStore } from "../lib/store";
import type { Message, Part, Showcase, ToolKind } from "../lib/types";
import { uiBridge } from "../lib/uiBridge";
import { CHAT_SIZES, colors, monoFont, radius, serifFont } from "../theme";
import { Composer } from "./Composer";
import { Markdown } from "./Markdown";
import { Mascot } from "./Mascot";

/* -------------------------------------------------------------- top bar */

export function TopBar() {
  const { activeSession, activeProject, mode, setMode, setSidebarOpen, createSession, hydrated, streaming } = useStore();
  const [voice, setVoiceState] = useState(uiBridge.voiceState());
  useEffect(() => uiBridge.subscribeVoice(setVoiceState), []);
  const title =
    mode === "browser" ? "Browser" : activeSession?.title || activeProject?.name || "New session";
  const expression = streaming ? "thinking" : voice === "listening" ? "listening" : voice === "speaking" ? "speaking" : "idle";
  return (
    <View style={styles.topbar}>
      <Pressable style={styles.topBtn} onPress={() => setSidebarOpen(true)} hitSlop={6}>
        <Menu size={19} color={colors.text2} />
      </Pressable>
      <Mascot size={26} expression={expression} />
      <Text style={styles.topTitle} numberOfLines={1}>
        {hydrated ? title : "Lantas"}
      </Text>
      <View style={styles.segment}>
        <Pressable
          style={[styles.segBtn, mode === "chat" && styles.segActive]}
          onPress={() => setMode("chat")}
        >
          <MessageSquare size={12} color={mode === "chat" ? colors.text : colors.text3} />
          <Text style={[styles.segText, mode === "chat" && styles.segTextActive]}>Chat</Text>
        </Pressable>
        <Pressable
          style={[styles.segBtn, mode === "browser" && styles.segActive]}
          onPress={() => setMode("browser")}
        >
          <Globe size={12} color={mode === "browser" ? colors.text : colors.text3} />
          <Text style={[styles.segText, mode === "browser" && styles.segTextActive]}>Browser</Text>
        </Pressable>
      </View>
      <Pressable
        style={styles.topBtn}
        onPress={() => {
          setMode("chat");
          createSession();
        }}
        hitSlop={6}
      >
        <Plus size={19} color={colors.text2} />
      </Pressable>
    </View>
  );
}

/* ---------------------------------------------------------------- home */

const SUGGESTIONS: Array<{ title: string; prompt: string; Icon: typeof Music }> = [
  { title: "Play a song", prompt: "Play Blinding Lights by The Weeknd.", Icon: Music },
  { title: "Take a screenshot", prompt: "Take a screenshot.", Icon: Camera },
  { title: "Turn it down", prompt: "Turn the volume down.", Icon: Volume2 },
  { title: "Search the web", prompt: "Search the web for the latest AI news and summarize the top sources.", Icon: Search },
  { title: "Open a page", prompt: "Open lantasapp.vercel.app in the browser and tell me what's new.", Icon: Globe },
  { title: "Phone status", prompt: "What's my battery and network status?", Icon: Smartphone },
];

export function HomeScreen() {
  const { state, sendMessage, openSettings, syncStatus, activeProject, streaming } = useStore();
  const insets = useSafeAreaInsets();
  const [voice, setVoiceState] = useState(uiBridge.voiceState());
  useEffect(() => uiBridge.subscribeVoice(setVoiceState), []);
  const settings = state.settings;
  const configured = isConfigured(settings.defaultProvider, settings.providers[settings.defaultProvider]);
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[styles.homeScroll, { paddingBottom: Math.max(insets.bottom, 12) + 10 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.homeInner}>
          <Mascot
            size={92}
            expression={streaming ? "thinking" : voice === "listening" ? "listening" : voice === "speaking" ? "speaking" : "idle"}
          />
          <Text style={styles.homeTitle}>Ask, build or browse</Text>
          <Text style={styles.homeLine}>One thread for your phone, the web and your music.</Text>
          <View style={{ height: 24 }} />
          <Composer
            variant="home"
            onSend={(text, attachments) => {
              void sendMessage(text, attachments);
            }}
          />
          <View style={styles.suggestions}>
            {SUGGESTIONS.map((item) => (
              <Pressable
                key={item.title}
                style={({ pressed }) => [styles.suggestion, pressed && { backgroundColor: colors.raised }]}
                onPress={() => {
                  void sendMessage(item.prompt);
                }}
              >
                <item.Icon size={14} color={colors.text2} />
                <Text style={styles.suggestionText} numberOfLines={1}>
                  {item.title}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.homeFoot}>
            {activeProject ? (
              <View style={styles.footItem}>
                <Folder size={13} color={colors.text3} />
                <Text style={styles.footText} numberOfLines={1}>
                  {activeProject.name}
                </Text>
              </View>
            ) : (
              <View style={styles.footItem}>
                <Smartphone size={13} color={colors.text4} />
                <Text style={styles.footText}>On this phone</Text>
              </View>
            )}
            {syncStatus === "connected" ? (
              <View style={styles.footItem}>
                <View style={[styles.dot, { backgroundColor: colors.ok }]} />
                <Text style={styles.footText}>Computer synced</Text>
              </View>
            ) : null}
            <View style={{ flex: 1 }} />
            <Pressable style={styles.footItem} onPress={openSettings}>
              <View style={[styles.dot, { backgroundColor: configured ? colors.ok : colors.text4 }]} />
              <Text style={styles.footText} numberOfLines={1}>
                {configured ? prettyModel(settings.defaultModel) || settings.defaultModel : "No provider connected"}
              </Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/* --------------------------------------------------------------- chat */

export function ChatScreen() {
  const { activeSession, sendMessage, stop, streaming } = useStore();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  if (!activeSession) return null;
  const messages = activeSession.messages;
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={styles.thread}
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {messages.map((message) => (
          <MessageView key={message.id} message={message} />
        ))}
        <View style={{ height: 6 }} />
      </ScrollView>
      <View style={[styles.composerDock, { paddingBottom: Math.max(insets.bottom, 8) + 4 }]}>
        <Composer
          variant="chat"
          busy={streaming}
          onSend={(text, attachments) => {
            void sendMessage(text, attachments);
          }}
          onStop={stop}
        />
      </View>
    </KeyboardAvoidingView>
  );
}

/* ----------------------------------------------------------- messages */

function formatDuration(ms?: number): string {
  if (ms === undefined || ms === null) return "";
  return `${Math.max(0.1, ms / 1000).toFixed(1)}s`;
}

function toolIcon(tool: ToolKind, name?: string) {
  if (name === "browser" || tool === "browser") return Globe;
  if (name === "phone" || tool === "phone") return Smartphone;
  if (name === "music" || tool === "music") return Music;
  if (name === "computer" || tool === "computer") return Monitor;
  if (name === "files" || tool === "files" || tool === "project") return Folder;
  if (name === "github" || tool === "github") return GitBranch;
  if (name === "mcp" || tool === "mcp") return Plug;
  if (name === "mobile" || tool === "mobile") return Smartphone;
  if (name === "web_search" || tool === "search") return Search;
  if (tool === "web") return Globe;
  return Wrench;
}

function MessageView({ message }: { message: Message }) {
  const { state } = useStore();
  const chatSize = CHAT_SIZES[state.settings.chatSize] ?? CHAT_SIZES.default;
  if (message.role === "user") {
    const text = message.parts
      .filter((part): part is Extract<Part, { kind: "text" }> => part.kind === "text")
      .map((part) => part.text)
      .join("\n");
    const images = (message.attachments ?? []).filter((attachment) => attachment.kind === "image");
    const files = (message.attachments ?? []).filter((attachment) => attachment.kind === "text");
    return (
      <View style={styles.userRow}>
        {images.length > 0 ? (
          <View style={styles.userImages}>
            {images.map((attachment) => (
              <Image
                key={attachment.id}
                source={{ uri: attachment.uri ?? attachment.body }}
                style={styles.userImage}
                resizeMode="cover"
              />
            ))}
          </View>
        ) : null}
        {files.length > 0 ? (
          <View style={styles.userFiles}>
            {files.map((attachment) => (
              <View key={attachment.id} style={styles.userFileChip}>
                <FileText size={12} color={colors.text2} />
                <Text style={styles.userFileText} numberOfLines={1}>
                  {attachment.name}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        {text ? (
          <View style={styles.userBubble}>
            <Text style={[styles.userText, { fontSize: chatSize.text, lineHeight: chatSize.line }]} selectable>
              {text}
            </Text>
          </View>
        ) : null}
      </View>
    );
  }

  const hasContent = message.parts.length > 0;
  return (
    <View style={styles.assistantRow}>
      {message.parts.map((part) => {
        switch (part.kind) {
          case "reasoning":
            return <ReasoningBlock key={part.id} part={part} />;
          case "tool":
            return <ToolRow key={part.id} part={part} />;
          case "showcase":
            return <ShowcaseCard key={part.id} showcase={part.showcase} />;
          case "approval":
            return <ApprovalCard key={part.id} part={part} />;
          case "text":
            return (
              <View key={part.id} style={styles.textPart}>
                <Markdown text={part.text} />
              </View>
            );
          case "note":
            return (
              <Text key={part.id} style={styles.noteText}>
                {part.text}
              </Text>
            );
          default:
            return null;
        }
      })}
      {message.streaming && !hasContent ? (
        <View style={styles.thinkingRow}>
          <Mascot size={30} expression="thinking" />
          <Text style={styles.thinkingText}>Thinking…</Text>
        </View>
      ) : null}
    </View>
  );
}

function ReasoningBlock({ part }: { part: Extract<Part, { kind: "reasoning" }> }) {
  const [override, setOverride] = useState<boolean | null>(null);
  const open = override ?? part.state === "run";
  return (
    <View style={styles.reasoningCard}>
      <Pressable style={styles.reasoningHead} onPress={() => setOverride(!open)}>
        <Brain size={14} color={colors.text3} />
        <Text style={styles.reasoningTitle}>
          {part.state === "run"
            ? "Thinking…"
            : `Thought process${part.durationMs ? ` (${Math.max(1, Math.round(part.durationMs / 1000))}s)` : ""}`}
        </Text>
        {open ? <ChevronDown size={14} color={colors.text4} /> : <ChevronRight size={14} color={colors.text4} />}
      </Pressable>
      {open && part.text ? (
        <Text style={styles.reasoningText} selectable>
          {part.text}
        </Text>
      ) : null}
    </View>
  );
}

function ToolRow({ part }: { part: Extract<Part, { kind: "tool" }> }) {
  const [open, setOpen] = useState(false);
  const Icon = toolIcon(part.tool, part.name);
  const failed = part.state === "error";
  const detail = part.detail?.trim();
  return (
    <View style={{ marginBottom: 2 }}>
      <Pressable style={styles.toolRow} onPress={() => detail && setOpen((value) => !value)}>
        <Icon size={14} color={failed ? colors.err : colors.text3} />
        <Text style={[styles.toolLabel, failed && { color: colors.err }]} numberOfLines={1}>
          {part.label}
        </Text>
        {part.state === "run" ? (
          <ActivityIndicator size="small" color={colors.text3} style={{ transform: [{ scale: 0.65 }] }} />
        ) : (
          <Text style={styles.toolDuration}>{formatDuration(part.durationMs)}</Text>
        )}
        {detail ? (
          open ? <ChevronDown size={12} color={colors.text4} /> : <ChevronRight size={12} color={colors.text4} />
        ) : null}
      </Pressable>
      {open && detail ? (
        <View style={styles.toolDetailBox}>
          <Text style={styles.toolDetailText} selectable>
            {detail}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function ShowcaseCard({ showcase }: { showcase: Showcase }) {
  if (showcase.kind === "image" && showcase.src) {
    return (
      <View style={styles.showcaseCard}>
        <Image source={{ uri: showcase.src }} style={styles.showcaseImage} resizeMode="contain" />
        {showcase.title || showcase.caption ? (
          <View style={styles.showcaseFoot}>
            <Text style={styles.showcaseTitle} numberOfLines={1}>
              {showcase.title}
            </Text>
            {showcase.caption ? (
              <Text style={styles.showcaseCaption} numberOfLines={1}>
                {showcase.caption}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  }
  return null;
}

function ApprovalCard({ part }: { part: Extract<Part, { kind: "approval" }> }) {
  const { resolveApproval } = useStore();
  const pending = part.state === "pending";
  const args = JSON.stringify(part.call.args ?? {});
  return (
    <View style={styles.approvalCard}>
      <Text style={styles.approvalTitle}>Lantas asks to: {part.label}</Text>
      <Text style={styles.approvalArgs} numberOfLines={3}>
        {part.call.name} {args === "{}" ? "" : args}
      </Text>
      {pending ? (
        <View style={styles.approvalButtons}>
          <Pressable
            style={[styles.approvalBtn, styles.approvalDecline]}
            onPress={() => resolveApproval(part.approvalId, false)}
          >
            <Text style={styles.approvalDeclineText}>Decline</Text>
          </Pressable>
          <Pressable
            style={[styles.approvalBtn, styles.approvalAllow]}
            onPress={() => resolveApproval(part.approvalId, true)}
          >
            <Text style={styles.approvalAllowText}>Allow</Text>
          </Pressable>
        </View>
      ) : (
        <Text style={[styles.approvalState, { color: part.state === "allowed" ? colors.ok : colors.text3 }]}>
          {part.state === "allowed" ? "Allowed" : "Declined"}
        </Text>
      )}
    </View>
  );
}

/* -------------------------------------------------------------- styles */

const styles = StyleSheet.create({
  topbar: {
    height: 46,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
    backgroundColor: colors.bg,
    gap: 6,
  },
  topBtn: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 9,
  },
  topTitle: { flex: 1, color: colors.text2, fontSize: 13.5, fontWeight: "500" },
  segment: {
    flexDirection: "row",
    backgroundColor: colors.raised,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 2,
  },
  segBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  segActive: { backgroundColor: colors.raised2 },
  segText: { color: colors.text3, fontSize: 12, fontWeight: "500" },
  segTextActive: { color: colors.text },

  homeScroll: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 16,
    paddingTop: 18,
  },
  homeInner: { alignItems: "center", width: "100%", maxWidth: 560, alignSelf: "center" },
  homeTitle: {
    fontFamily: serifFont,
    color: colors.text,
    fontSize: 29,
    fontWeight: "600",
    letterSpacing: -0.6,
    marginTop: 16,
    textAlign: "center",
  },
  homeLine: {
    color: colors.text3,
    fontSize: 13.5,
    lineHeight: 20,
    marginTop: 8,
    textAlign: "center",
  },
  suggestions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 8,
    marginTop: 18,
    width: "100%",
  },
  suggestion: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: "transparent",
  },
  suggestionText: { color: colors.text2, fontSize: 12.5, fontWeight: "500" },
  homeFoot: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 18,
    width: "100%",
    paddingHorizontal: 4,
  },
  footItem: { flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 },
  footText: { color: colors.text3, fontSize: 11.5, flexShrink: 1 },
  dot: { width: 6, height: 6, borderRadius: 3 },

  thread: { paddingHorizontal: 14, paddingTop: 14, paddingBottom: 8, width: "100%", maxWidth: 760, alignSelf: "center" },
  userRow: { alignItems: "flex-end", marginBottom: 14 },
  userImages: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 6, justifyContent: "flex-end" },
  userImage: { width: 168, height: 126, borderRadius: 14, backgroundColor: colors.raised2 },
  userFiles: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 6, justifyContent: "flex-end" },
  userFileChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: colors.raised2,
    borderRadius: 9,
    paddingHorizontal: 8,
    paddingVertical: 5,
    maxWidth: 220,
  },
  userFileText: { color: colors.text2, fontSize: 12, flexShrink: 1 },
  userBubble: {
    backgroundColor: colors.userBubble,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
    maxWidth: "88%",
  },
  userText: { color: colors.text, fontSize: 15, lineHeight: 21.5 },
  assistantRow: { marginBottom: 14, width: "100%" },
  textPart: { marginBottom: 4 },
  thinkingRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 },
  thinkingText: { color: colors.text3, fontSize: 13.5 },
  noteText: { color: colors.text3, fontSize: 13, lineHeight: 19, marginBottom: 8 },

  reasoningCard: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.lg,
    backgroundColor: colors.raised,
    marginBottom: 10,
    overflow: "hidden",
  },
  reasoningHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  reasoningTitle: { flex: 1, color: colors.text2, fontSize: 13, fontWeight: "500" },
  reasoningText: {
    color: colors.text2,
    fontSize: 13,
    lineHeight: 19.5,
    paddingHorizontal: 12,
    paddingBottom: 12,
  },

  toolRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 6,
    paddingHorizontal: 2,
    minHeight: 30,
  },
  toolLabel: { flex: 1, color: colors.text2, fontSize: 13.5 },
  toolDuration: { color: colors.text4, fontSize: 11, fontFamily: monoFont },
  toolDetailBox: {
    backgroundColor: colors.toolBg,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    padding: 10,
    marginBottom: 6,
    marginLeft: 22,
  },
  toolDetailText: { color: colors.text3, fontSize: 12, lineHeight: 17.5, fontFamily: monoFont },

  showcaseCard: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.lg,
    overflow: "hidden",
    backgroundColor: colors.raised,
    marginBottom: 10,
  },
  showcaseImage: { width: "100%", height: 330, backgroundColor: "#111112" },
  showcaseFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  showcaseTitle: { color: colors.text2, fontSize: 12.5, fontWeight: "500", flexShrink: 1 },
  showcaseCaption: { color: colors.text4, fontSize: 11, flexShrink: 1 },

  approvalCard: {
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius.lg,
    backgroundColor: colors.raised,
    padding: 12,
    marginBottom: 10,
  },
  approvalTitle: { color: colors.text, fontSize: 13.5, fontWeight: "600" },
  approvalArgs: { color: colors.text3, fontSize: 12, lineHeight: 17, marginTop: 4, fontFamily: monoFont },
  approvalButtons: { flexDirection: "row", gap: 8, marginTop: 10, justifyContent: "flex-end" },
  approvalBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  approvalDecline: { borderWidth: 1, borderColor: colors.lineStrong },
  approvalDeclineText: { color: colors.text2, fontSize: 13, fontWeight: "500" },
  approvalAllow: { backgroundColor: colors.accent },
  approvalAllowText: { color: colors.accentInk, fontSize: 13, fontWeight: "600" },
  approvalState: { fontSize: 12.5, marginTop: 8 },

  composerDock: {
    paddingHorizontal: 12,
    paddingTop: 6,
    backgroundColor: colors.bg,
  },
});
