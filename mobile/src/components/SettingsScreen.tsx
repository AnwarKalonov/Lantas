import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cpu,
  Info,
  Key,
  Mic,
  Monitor,
  Music,
  Palette,
  Plug,
  RefreshCw,
  Search,
  Server,
  Shield,
  Smile,
  Smartphone,
  X,
} from "lucide-react-native";
import { providerLabel, MUSIC_PROVIDERS } from "../lib/music";
import { isConfigured, prettyModel, testProvider } from "../lib/providers";
import { PROVIDERS, providerMeta } from "../lib/providersData";
import { useStore } from "../lib/store";
import type { MusicProvider, ProviderId } from "../lib/types";
import { accentColor, colors, radius } from "../theme";
import { BUILT_IN_MASCOTS } from "../lib/mascot";
import { ModelPickerSheet } from "./ModelPicker";
import { SlideScreen } from "./SlideScreen";
import {
  AppearancePanel,
  ComputerPanel,
  IntegrationsPanel,
  MascotPanel,
  McpPanel,
  MobileControlPanel,
  PermissionsPanel,
  SkillsPanel,
  VoicePanel,
} from "./MoreSettings";

/** The Lantas brand mark (cream pixel art), the same mark as the app icon. */
const BRAND_LOGO = require("../../assets/logo-mark.png");

type Panel =
  | "model"
  | "appearance"
  | "mascot"
  | "voice"
  | "permissions"
  | "skills"
  | "integrations"
  | "mcp"
  | "computer"
  | "mobile"
  | "providers"
  | "music"
  | "about";

/** Each page has the same header as a Lantas desktop settings page: title and one-line lede. */
const PANE: Record<Panel, { title: string; lede: string }> = {
  model: {
    title: "Model",
    lede: "The default agent, the model and how phone actions ask for permission.",
  },
  appearance: {
    title: "Appearance",
    lede: "Accent color, chat text size and motion. It stays in step with Lantas on the computer.",
  },
  mascot: {
    title: "Mascot",
    lede: "Pick the mascot that sits in the chat and the colors it wears.",
  },
  voice: {
    title: "Voice",
    lede: "Read replies aloud, use the mic button and tune how Lantas sounds.",
  },
  permissions: {
    title: "Permissions",
    lede: "What Lantas may do on this phone, and the Android permissions it needs.",
  },
  skills: {
    title: "Skills",
    lede: "Short instructions the assistant follows when a task matches. They sync from Lantas desktop.",
  },
  integrations: {
    title: "Integrations",
    lede: "Connect GitHub and Composio so the assistant can work with your repos and apps.",
  },
  mcp: {
    title: "MCP servers",
    lede: "Remote Model Context Protocol servers the assistant can call through the computer link.",
  },
  computer: {
    title: "Computer",
    lede: "Pair with Lantas on your computer to sync and to use its local models.",
  },
  mobile: {
    title: "Mobile control",
    lede: "Let the assistant read this screen and tap, type and swipe for you.",
  },
  providers: {
    title: "Providers",
    lede: "API keys and addresses for every AI service. Each provider keeps its own models.",
  },
  music: {
    title: "Music",
    lede: "Where songs open when you ask Lantas to play something.",
  },
  about: {
    title: "About",
    lede: "Lantas for Android.",
  },
};

function Card({ children }: { children: React.ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

/* ----------------------------------------------------------- providers */

function ProviderRow({ id }: { id: ProviderId }) {
  const { state, updateProvider } = useStore();
  const meta = providerMeta(id);
  const config = state.settings.providers[id];
  const [open, setOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [modelDraft, setModelDraft] = useState("");
  const accent = accentColor(state.settings.accent);
  const configured = isConfigured(id, config);

  const addModel = () => {
    const model = modelDraft.trim();
    if (!model) return;
    if (!config.models.includes(model)) updateProvider(id, { models: [...config.models, model] });
    setModelDraft("");
  };

  const runTest = async () => {
    setTesting(true);
    setResult(null);
    const answer = await testProvider(id, config);
    if (answer.ok && answer.models.length) updateProvider(id, { models: answer.models });
    setResult({ ok: answer.ok, text: answer.detail });
    setTesting(false);
  };

  return (
    <View style={styles.providerRow}>
      <Pressable style={styles.providerHead} onPress={() => setOpen(!open)}>
        <View style={[styles.dot, { backgroundColor: configured ? colors.ok : colors.text4 }]} />
        <View style={{ flex: 1 }}>
          <Text style={styles.providerName}>{meta.name}</Text>
          <Text style={styles.providerDesc} numberOfLines={1}>
            {meta.description}
          </Text>
        </View>
        {open ? <ChevronUp size={15} color={colors.text4} /> : <ChevronDown size={15} color={colors.text4} />}
      </Pressable>
      {open ? (
        <View style={styles.providerBody}>
          <Text style={styles.fieldLabel}>API key</Text>
          <TextInput
            value={config.apiKey}
            onChangeText={(text) => {
              updateProvider(id, { apiKey: text });
              setResult(null);
            }}
            placeholder={meta.needsKey ? "Paste your API key" : "Optional"}
            placeholderTextColor={colors.text3}
            style={styles.input}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            selectionColor={accent}
          />
          <Text style={styles.fieldLabel}>Base URL</Text>
          <TextInput
            value={config.baseUrl}
            onChangeText={(text) => {
              updateProvider(id, { baseUrl: text });
              setResult(null);
            }}
            placeholder={meta.baseUrl || "https://..."}
            placeholderTextColor={colors.text3}
            style={styles.input}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            selectionColor={accent}
          />
          <View style={styles.providerActions}>
            <Pressable style={styles.testBtn} onPress={() => void runTest()} disabled={testing}>
              {testing ? <ActivityIndicator size="small" color={colors.text2} /> : <RefreshCw size={13} color={colors.text2} />}
              <Text style={styles.testBtnText}>{testing ? "Testing…" : "Test connection"}</Text>
            </Pressable>
            {result ? (
              <Text style={[styles.testResult, { color: result.ok ? colors.ok : colors.err }]} numberOfLines={3}>
                {result.text}
              </Text>
            ) : null}
          </View>
          <Text style={styles.fieldLabel}>Add a model id</Text>
          <View style={styles.modelAddRow}>
            <TextInput
              value={modelDraft}
              onChangeText={setModelDraft}
              placeholder="e.g. gpt-5.1"
              placeholderTextColor={colors.text3}
              style={[styles.input, { flex: 1 }]}
              autoCapitalize="none"
              autoCorrect={false}
              selectionColor={accent}
              onSubmitEditing={addModel}
            />
            <Pressable style={styles.addBtn} onPress={addModel}>
              <Text style={styles.addBtnText}>Add</Text>
            </Pressable>
          </View>
          <Text style={styles.providerHint}>
            {config.models.length ? `${config.models.length} models ready in the model picker.` : `Docs: ${meta.docs}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/* ---------------------------------------------------------- model panel */

function ModelPanel() {
  const { state, updateSettings } = useStore();
  const settings = state.settings;
  const [modelPicker, setModelPicker] = useState(false);
  const provider = providerMeta(settings.defaultProvider);
  const configuredCount = PROVIDERS.filter((meta) => isConfigured(meta.id, settings.providers[meta.id])).length;
  const accent = accentColor(settings.accent);
  return (
    <>
      <Card>
        <Text style={styles.blockTitle}>Agent</Text>
        <View style={styles.pillRow}>
          {(["build", "plan", "chat"] as const).map((agent) => {
            const active = settings.defaultAgent === agent;
            return (
              <Pressable
                key={agent}
                style={[styles.pill, active && styles.pillActive]}
                onPress={() => updateSettings({ defaultAgent: agent })}
              >
                <Text style={[styles.pillText, active && styles.pillTextActive]}>
                  {agent === "build" ? "Build" : agent === "plan" ? "Plan" : "Chat"}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.fieldLabel}>Default model</Text>
        <Pressable style={styles.modelRow} onPress={() => setModelPicker(true)}>
          <View style={[styles.dot, { backgroundColor: configuredCount ? colors.ok : colors.text4 }]} />
          <Text style={styles.modelRowText} numberOfLines={1}>
            {configuredCount
              ? `${provider.name} · ${prettyModel(settings.defaultModel) || settings.defaultModel}`
              : "No provider connected yet"}
          </Text>
          <ChevronRight size={15} color={colors.text4} />
        </Pressable>
        <Text style={styles.helpText}>
          Tip: pair with your computer to use its local models under “This computer”.
        </Text>
      </Card>
      <Card>
        <Text style={[styles.blockTitle, { marginTop: 0 }]}>Phone and computer actions</Text>
        <View style={styles.pillRow}>
          {(["auto", "ask"] as const).map((mode) => {
            const active = settings.permissionMode === mode;
            return (
              <Pressable
                key={mode}
                style={[styles.pill, active && styles.pillActive]}
                onPress={() => updateSettings({ permissionMode: mode })}
              >
                <Text style={[styles.pillText, active && styles.pillTextActive]}>
                  {mode === "auto" ? "Run without asking" : "Ask first"}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.helpText}>
          {settings.permissionMode === "ask"
            ? "Lantas asks in the chat before it acts on the phone, files, GitHub, MCP or the computer."
            : "Lantas runs actions right away. Browser, music and web search never ask."}
        </Text>
        <Text style={[styles.helpText, { color: accent }]}>
          This is the same choice as “Ask before actions” in Permissions.
        </Text>
      </Card>
      <ModelPickerSheet visible={modelPicker} onClose={() => setModelPicker(false)} />
    </>
  );
}

/* --------------------------------------------------------------- screen */

interface NavRow {
  id: Panel;
  title: string;
  hint: string;
  Icon: typeof Cpu;
}

interface NavGroup {
  label: string;
  ids: Panel[];
}

/** The same groups as the Lantas desktop settings rail, with the phone pages in them. */
const NAV_GROUPS: NavGroup[] = [
  { label: "Assistant", ids: ["model", "voice", "music"] },
  { label: "Look & feel", ids: ["appearance", "mascot"] },
  { label: "Models", ids: ["providers"] },
  { label: "Workspace", ids: ["permissions", "skills", "mobile"] },
  { label: "Connections", ids: ["computer", "integrations", "mcp"] },
  { label: "About", ids: ["about"] },
];

export function SettingsScreen() {
  const { settingsOpen, setSettingsOpen, state, updateSettings, syncStatus } = useStore();
  const insets = useSafeAreaInsets();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [query, setQuery] = useState("");
  // Every hook runs before the closed check: SettingsScreen stays mounted and
  // returns null while closed, so an early return here would change the hook
  // order when settings opens (React error, app crash).
  const settings = state.settings;
  const accent = accentColor(settings.accent);
  const configuredCount = PROVIDERS.filter((meta) => isConfigured(meta.id, settings.providers[meta.id])).length;
  const mascotName = BUILT_IN_MASCOTS.find((item) => item.id === settings.avatar)?.name ?? settings.avatar;
  const paired = Boolean(settings.sync.token);
  const syncOnline = paired && syncStatus === "connected";
  const modelName = configuredCount
    ? prettyModel(settings.defaultModel) || settings.defaultModel
    : "No provider yet";
  const providerName = configuredCount ? providerMeta(settings.defaultProvider).name : "Not set";

  const close = () => {
    setPanel(null);
    setQuery("");
    setSettingsOpen(false);
  };

  const rows: NavRow[] = useMemo(
    () => [
      {
        id: "model",
        title: "Model",
        hint: configuredCount ? `${modelName}` : "No provider yet",
        Icon: Cpu,
      },
      {
        id: "voice",
        title: "Voice",
        hint: `${settings.voice?.engine === "api" ? "Speech API" : "Phone voice"}${settings.voice?.speakReplies ? " · reads replies" : ""}`,
        Icon: Mic,
      },
      { id: "music", title: "Music", hint: providerLabel(settings.musicProvider), Icon: Music },
      { id: "appearance", title: "Appearance", hint: "Accent, chat size, motion", Icon: Palette },
      { id: "mascot", title: "Mascot", hint: mascotName, Icon: Smile },
      {
        id: "providers",
        title: "Providers",
        hint: configuredCount ? `${configuredCount} connected` : "None connected",
        Icon: Key,
      },
      {
        id: "permissions",
        title: "Permissions",
        hint: "Accessibility, files, Android permissions",
        Icon: Shield,
      },
      {
        id: "skills",
        title: "Skills",
        hint: settings.skills.length
          ? `${settings.skills.filter((item) => item.enabled !== false).length} of ${settings.skills.length} on`
          : "None synced yet",
        Icon: BookOpen,
      },
      { id: "mobile", title: "Mobile control", hint: "Screen, taps, volume and media keys", Icon: Smartphone },
      {
        id: "computer",
        title: "Computer",
        hint: paired ? `Paired${settings.sync.computerName ? ` · ${settings.sync.computerName}` : ""}` : "Not paired",
        Icon: Monitor,
      },
      {
        id: "integrations",
        title: "Integrations",
        hint: `GitHub${settings.githubUser ? ` · ${settings.githubUser}` : ""} · Composio`,
        Icon: Plug,
      },
      {
        id: "mcp",
        title: "MCP servers",
        hint: (settings.mcpServers?.length ?? 0) ? `${settings.mcpServers.length} servers` : "None yet",
        Icon: Server,
      },
      { id: "about", title: "About", hint: "Lantas 1.70.0", Icon: Info },
    ],
    [configuredCount, modelName, mascotName, paired, settings, syncStatus],
  );

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const byId = new Map(rows.map((row) => [row.id, row]));
    return NAV_GROUPS.map((group) => ({
      label: group.label,
      rows: group.ids
        .map((id) => byId.get(id))
        .filter((row): row is NavRow => Boolean(row))
        .filter((row) => !needle || row.title.toLowerCase().includes(needle) || row.hint.toLowerCase().includes(needle)),
    })).filter((group) => group.rows.length > 0);
  }, [rows, query]);

  const pane = panel ? PANE[panel] : null;
  if (!settingsOpen) return null;

  return (
    <SlideScreen>
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.bar}>
        {panel ? (
          <Pressable style={styles.barBtn} onPress={() => setPanel(null)} hitSlop={8} accessibilityLabel="Back to settings">
            <ChevronLeft size={21} color={colors.text2} />
          </Pressable>
        ) : (
          <View style={styles.brandMark}>
            <Image source={BRAND_LOGO} style={styles.brandLogo} resizeMode="contain" />
          </View>
        )}
        <Text style={styles.barTitle} numberOfLines={1}>
          Lantas <Text style={styles.barTitleEm}>Settings</Text>
        </Text>
        <Pressable style={styles.barBtn} onPress={close} hitSlop={8} accessibilityLabel="Close settings">
          <X size={19} color={colors.text2} />
        </Pressable>
      </View>

      <ScrollView
        key={panel ?? "home"}
        style={{ flex: 1 }}
        contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 16) + 28 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {panel === null ? (
          <>
            <Text style={styles.h2}>Settings</Text>
            <Text style={styles.lede}>
              Pick a section. Every setting here matches Lantas on your computer when the two are paired.
            </Text>

            <View style={styles.hero}>
              <View style={styles.heroTop}>
                <View style={styles.logoBox}>
                  <Image source={BRAND_LOGO} style={styles.logoBoxImg} resizeMode="contain" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.heroTitle}>Lantas for Android</Text>
                  <Text style={styles.heroSub}>Version 1.70.0</Text>
                </View>
                <View
                  style={[
                    styles.statusChip,
                    {
                      borderColor: syncOnline ? "rgba(127,209,139,0.35)" : colors.line,
                      backgroundColor: syncOnline ? "rgba(127,209,139,0.10)" : colors.raised2,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.dot,
                      {
                        backgroundColor: syncOnline
                          ? colors.ok
                          : syncStatus === "connecting"
                            ? colors.warn
                            : paired
                              ? colors.text3
                              : colors.text4,
                      },
                    ]}
                  />
                  <Text style={[styles.statusChipText, syncOnline && { color: colors.ok }]}>
                    {syncOnline ? "Computer on" : paired ? "Computer off" : "Standalone"}
                  </Text>
                </View>
              </View>
              <View style={styles.heroStats}>
                <Pressable style={styles.stat} onPress={() => setPanel("model")}>
                  <Text style={styles.statLabel}>Model</Text>
                  <Text style={styles.statValue} numberOfLines={1}>
                    {providerName}
                  </Text>
                  <Text style={styles.statSub} numberOfLines={1}>
                    {modelName}
                  </Text>
                </Pressable>
                <View style={styles.statDivider} />
                <Pressable style={styles.stat} onPress={() => setPanel("computer")}>
                  <Text style={styles.statLabel}>Computer</Text>
                  <Text style={styles.statValue} numberOfLines={1}>
                    {paired ? settings.sync.computerName || "Paired" : "Not paired"}
                  </Text>
                  <Text style={styles.statSub} numberOfLines={1}>
                    {paired ? (settings.sync.url ?? "").replace(/^https?:\/\//, "") : "Pair to share local models"}
                  </Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.search}>
              <Search size={14} color={colors.text4} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Find a setting"
                placeholderTextColor={colors.text3}
                style={styles.searchInput}
                selectionColor={accent}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {query ? (
                <Pressable onPress={() => setQuery("")} hitSlop={8} accessibilityLabel="Clear search">
                  <X size={13} color={colors.text3} />
                </Pressable>
              ) : null}
            </View>

            {groups.length === 0 ? (
              <Text style={styles.emptyText}>No setting matches “{query.trim()}”.</Text>
            ) : null}

            {groups.map((group) => (
              <View key={group.label} style={styles.group}>
                <Text style={styles.groupLabel}>{group.label}</Text>
                <View style={styles.groupCard}>
                  {group.rows.map((row, index) => (
                    <Pressable
                      key={row.id}
                      style={({ pressed }) => [
                        styles.navRow,
                        index > 0 && styles.navDivider,
                        pressed && styles.navPressed,
                      ]}
                      onPress={() => {
                        setQuery("");
                        setPanel(row.id);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`${row.title}. ${row.hint}`}
                    >
                      <View style={styles.navIcon}>
                        <row.Icon size={15} color={colors.text2} strokeWidth={1.9} />
                      </View>
                      <Text style={styles.navLabel} numberOfLines={1}>
                        {row.title}
                      </Text>
                      <Text style={styles.navHint} numberOfLines={1}>
                        {row.hint}
                      </Text>
                      <ChevronRight size={14} color={colors.text4} />
                    </Pressable>
                  ))}
                </View>
              </View>
            ))}

            <Text style={styles.foot}>Lantas 1.70.0 · Android</Text>
          </>
        ) : (
          <>
            <Text style={styles.h2}>{pane?.title}</Text>
            <Text style={styles.lede}>{pane?.lede}</Text>

            {panel === "model" ? <ModelPanel /> : null}
            {panel === "appearance" ? <AppearancePanel /> : null}
            {panel === "mascot" ? <MascotPanel /> : null}
            {panel === "voice" ? <VoicePanel /> : null}
            {panel === "permissions" ? <PermissionsPanel /> : null}
            {panel === "skills" ? <SkillsPanel /> : null}
            {panel === "integrations" ? <IntegrationsPanel /> : null}
            {panel === "mcp" ? <McpPanel /> : null}
            {panel === "computer" ? <ComputerPanel /> : null}
            {panel === "mobile" ? <MobileControlPanel /> : null}

            {panel === "providers" ? (
              <>
                <Card>
                  {PROVIDERS.map((meta, index) => (
                    <View key={meta.id} style={index > 0 ? styles.providerDivider : undefined}>
                      <ProviderRow id={meta.id} />
                    </View>
                  ))}
                </Card>
                <Text style={styles.note}>
                  “This computer” uses the local models on your paired computer. Its key and address come from the
                  computer link. Custom is any OpenAI-compatible server: add a base URL ending in /v1 and a model id.
                </Text>
              </>
            ) : null}

            {panel === "music" ? (
              <Card>
                {MUSIC_PROVIDERS.map((item: MusicProvider, index) => {
                  const isActive = settings.musicProvider === item;
                  return (
                    <Pressable
                      key={item}
                      style={[styles.optionRow, index > 0 && styles.optionDivider]}
                      onPress={() => updateSettings({ musicProvider: item })}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.optionText, isActive && { color: colors.text }]}>{providerLabel(item)}</Text>
                        {item === "youtube_music" ? <Text style={styles.optionHint}>Finds the top song and opens it at once</Text> : null}
                      </View>
                      {isActive ? <Check size={16} color={accent} /> : null}
                    </Pressable>
                  );
                })}
                <Text style={styles.helpText}>
                  Ask for a song by name and Lantas opens it in the music app or browser where it plays at once.
                  Pause, skip and volume keys work on the phone in the Lantas Android app (the APK); in Expo Go
                  they need the computer link.
                </Text>
              </Card>
            ) : null}

            {panel === "about" ? (
              <Card>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 10 }}>
                  <View style={styles.logoBox}>
                    <Image source={BRAND_LOGO} style={styles.logoBoxImg} resizeMode="contain" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.aboutTitle}>Lantas Mobile 1.70.0</Text>
                    <Text style={styles.aboutSub}>Android · app.lantas.mobile</Text>
                  </View>
                </View>
                <Text style={styles.aboutText}>
                  Same providers, chat, browser use, music, projects, GitHub, skills, MCP servers and computer sync
                  as Lantas desktop. Pair with your computer to use its local models on the phone.
                </Text>
                <Text style={[styles.aboutText, { marginTop: 10 }]}>
                  Mobile control follows OpenPhoneUse (MIT). In the Lantas Android app (the APK), Mobile control runs
                  on the phone itself with Android's accessibility service, so it reads a numbered screen list and
                  taps by element number, text or point, types, scrolls, swipes, runs batch steps and sees the fresh
                  screen after every action without a cable or computer. Expo Go cannot add that service, so there
                  Lantas uses the computer's ADB link. The Lantas notch sits on the camera cutout (through Lantas's
                  accessibility service), hidden at rest until you tap the camera; it opens as a one-line Lantas AI bar, with
                  Clipboard & Shelf, with a music player page while music plays and phone timer controls.
                </Text>
                <Text style={[styles.aboutText, { marginTop: 10 }]}>
                  The Lantas APK also changes media volume, sends media keys, opens any installed app by name, and
                  reads and writes files in phone storage when you allow “All files access”.
                </Text>
              </Card>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
    </SlideScreen>
  );
}

const styles = StyleSheet.create({
  root: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.bg, zIndex: 20 },
  bar: {
    height: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    backgroundColor: "#19191a",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  barBtn: { width: 34, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 10 },
  brandMark: {
    width: 28,
    height: 28,
    marginLeft: 2,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  brandLogo: { width: 13, height: 17 },
  logoBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#181b17",
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  logoBoxImg: { width: 20, height: 27 },
  barTitle: { flex: 1, color: colors.text, fontSize: 13.5, fontWeight: "600", letterSpacing: -0.1, marginLeft: 2 },
  barTitleEm: { color: colors.text4, fontWeight: "500" },
  content: { paddingHorizontal: 16, paddingTop: 20, width: "100%", maxWidth: 640, alignSelf: "center" },
  h2: { color: colors.text, fontSize: 22, fontWeight: "600", letterSpacing: -0.4, lineHeight: 28 },
  lede: { color: colors.text3, fontSize: 12.5, lineHeight: 19, marginTop: 5, marginBottom: 16, maxWidth: 560 },

  hero: {
    backgroundColor: "#1c1c1d",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 17,
    padding: 14,
    marginBottom: 16,
  },
  heroTop: { flexDirection: "row", alignItems: "center", gap: 12 },
  heroTitle: { color: colors.text, fontSize: 14.5, fontWeight: "600", letterSpacing: -0.1 },
  heroSub: { color: colors.text3, fontSize: 11.5, marginTop: 2 },
  statusChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  statusChipText: { color: colors.text3, fontSize: 10.5, fontWeight: "600" },
  heroStats: {
    flexDirection: "row",
    marginTop: 13,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  stat: { flex: 1, minWidth: 0 },
  statDivider: { width: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginHorizontal: 12 },
  statLabel: {
    color: colors.text4,
    fontSize: 10,
    fontWeight: "600",
    letterSpacing: 0.5,
    textTransform: "uppercase",
  },
  statValue: { color: colors.text, fontSize: 12.5, fontWeight: "500", marginTop: 4 },
  statSub: { color: colors.text3, fontSize: 11, marginTop: 1 },

  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    height: 38,
    backgroundColor: "#1b1b1c",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 11,
    paddingHorizontal: 11,
    marginBottom: 16,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: 13, paddingVertical: 0 },
  emptyText: { color: colors.text3, fontSize: 12.5, textAlign: "center", paddingVertical: 18 },

  group: { marginBottom: 16 },
  groupLabel: {
    color: colors.text4,
    fontSize: 10.5,
    fontWeight: "600",
    letterSpacing: 0.5,
    textTransform: "uppercase",
    marginBottom: 7,
    paddingHorizontal: 4,
  },
  groupCard: {
    backgroundColor: "#1c1c1d",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    overflow: "hidden",
  },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  navDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  navPressed: { backgroundColor: "rgba(255,255,255,0.045)" },
  navIcon: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.045)",
    borderWidth: 1,
    borderColor: colors.line,
  },
  navLabel: { color: colors.text, fontSize: 13.5, fontWeight: "500", flexShrink: 1 },
  navHint: { color: colors.text4, fontSize: 11.5, marginLeft: "auto", maxWidth: "46%", textAlign: "right" },
  foot: { color: colors.text4, fontSize: 10.5, textAlign: "center", marginTop: 2, marginBottom: 6 },

  card: {
    backgroundColor: "#1c1c1d",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 17,
    padding: 14,
    marginBottom: 12,
  },
  blockTitle: { color: colors.text, fontSize: 13, fontWeight: "600", letterSpacing: -0.1, marginBottom: 8 },
  fieldLabel: { color: colors.text3, fontSize: 11.5, fontWeight: "600", marginBottom: 6, marginTop: 12 },
  input: {
    backgroundColor: "#151516",
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 11,
    paddingHorizontal: 11,
    paddingVertical: 10,
    color: colors.text,
    fontSize: 13.5,
  },
  pillRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  pill: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.raised,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  pillActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  pillText: { color: colors.text2, fontSize: 12.5, fontWeight: "500" },
  pillTextActive: { color: colors.accentInk, fontWeight: "600" },
  helpText: { color: colors.text3, fontSize: 12, lineHeight: 18, marginTop: 10 },
  note: { color: colors.text3, fontSize: 12, lineHeight: 18, paddingHorizontal: 4, marginBottom: 8 },
  modelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 11,
    paddingHorizontal: 11,
    paddingVertical: 12,
    backgroundColor: "#151516",
  },
  modelRowText: { flex: 1, color: colors.text, fontSize: 13.5 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  providerDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  providerRow: { paddingVertical: 2 },
  providerHead: { flexDirection: "row", alignItems: "center", gap: 9, paddingVertical: 11 },
  providerName: { color: colors.text, fontSize: 14, fontWeight: "500" },
  providerDesc: { color: colors.text3, fontSize: 11.5, marginTop: 2 },
  providerBody: { paddingBottom: 12 },
  providerActions: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 10, flexWrap: "wrap" },
  testBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  testBtnText: { color: colors.text2, fontSize: 12.5, fontWeight: "500" },
  testResult: { flex: 1, fontSize: 12, lineHeight: 16, minWidth: 120 },
  modelAddRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  addBtn: {
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: 11,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  addBtnText: { color: colors.text2, fontSize: 12.5, fontWeight: "500" },
  providerHint: { color: colors.text4, fontSize: 11, marginTop: 8 },
  optionRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12 },
  optionDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  optionText: { color: colors.text2, fontSize: 13.5, fontWeight: "500" },
  optionHint: { color: colors.text4, fontSize: 11.5, marginTop: 2 },
  aboutTitle: { color: colors.text, fontSize: 15, fontWeight: "600" },
  aboutSub: { color: colors.text3, fontSize: 12, marginTop: 3 },
  aboutText: { color: colors.text3, fontSize: 12.5, lineHeight: 19 },
});
