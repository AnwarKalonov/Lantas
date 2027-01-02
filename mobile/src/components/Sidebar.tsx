import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Animated,
  Easing,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ChevronRight,
  Folder,
  MoreHorizontal,
  Plus,
  Search,
  Settings as SettingsIcon,
} from "lucide-react-native";
import { isConfigured, prettyModel } from "../lib/providers";
import { providerMeta } from "../lib/providersData";
import { useStore } from "../lib/store";
import { colors, radius } from "../theme";
import { Mascot } from "./Mascot";

export function Sidebar() {
  const {
    state,
    sidebarOpen,
    setSidebarOpen,
    selectSession,
    deleteSession,
    createSession,
    openSettings,
    setProjectsOpen,
    syncStatus,
  } = useStore();
  const insets = useSafeAreaInsets();
  const { width: screenW } = useWindowDimensions();
  const panelW = Math.min(322, (screenW * 82) / 100);
  const [query, setQuery] = useState("");
  const [mounted, setMounted] = useState(sidebarOpen);
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (sidebarOpen) {
      setMounted(true);
      Animated.timing(anim, {
        toValue: 1,
        duration: 250,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    } else if (mounted) {
      Animated.timing(anim, {
        toValue: 0,
        duration: 190,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) setMounted(false);
      });
    }
  }, [sidebarOpen, mounted, anim]);

  // Swipe the panel left to close it.
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => g.dx < -12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
        onPanResponderMove: (_, g) => {
          const next = 1 + g.dx / panelW;
          anim.setValue(Math.max(0, Math.min(1, next)));
        },
        onPanResponderRelease: (_, g) => {
          if (g.dx < -70 || g.vx < -0.45) {
            setSidebarOpen(false);
          } else {
            Animated.spring(anim, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 4 }).start();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(anim, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 4 }).start();
        },
      }),
    [anim, panelW, setSidebarOpen],
  );

  const sessions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return state.sessions;
    return state.sessions.filter((session) => {
      if (session.title.toLowerCase().includes(needle)) return true;
      return session.messages.some((message) =>
        message.parts.some((part) => part.kind === "text" && part.text.toLowerCase().includes(needle)),
      );
    });
  }, [state.sessions, query]);

  if (!mounted) return null;

  const settings = state.settings;
  const activeProvider = providerMeta(settings.defaultProvider);
  const configured = isConfigured(settings.defaultProvider, settings.providers[settings.defaultProvider]);
  const sync = settings.sync;
  const syncText = !sync.token
    ? "Not paired with a computer"
    : syncStatus === "connected"
      ? `Computer · ${sync.computerName || "connected"}`
      : syncStatus === "connecting"
        ? "Syncing with computer…"
        : "Computer offline · saved here";

  const askDelete = (id: string, title: string) => {
    Alert.alert(title || "New session", "Delete this chat? It is also removed from your computer on the next sync.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => deleteSession(id) },
    ]);
  };

  const translateX = anim.interpolate({ inputRange: [0, 1], outputRange: [-panelW - 12, 0] });

  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 15 }]} pointerEvents={sidebarOpen ? "auto" : "none"}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: anim }]}>
        <Pressable style={styles.backdrop} onPress={() => setSidebarOpen(false)} />
      </Animated.View>
      <Animated.View
        {...pan.panHandlers}
        style={[
          styles.panel,
          { width: panelW, paddingTop: insets.top + 10, paddingBottom: insets.bottom + 10, transform: [{ translateX }] },
        ]}
      >
        <View style={styles.brandRow}>
          <Mascot size={30} />
          <Text style={styles.brand}>Lantas</Text>
          <Text style={styles.brandTag}>Android</Text>
        </View>

        <Pressable style={styles.newChat} onPress={() => createSession()}>
          <Plus size={16} color={colors.text} />
          <Text style={styles.newChatText}>New chat</Text>
        </Pressable>

        <View style={styles.searchBox}>
          <Search size={14} color={colors.text4} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search"
            placeholderTextColor={colors.text3}
            style={styles.searchInput}
            selectionColor={colors.brand}
          />
        </View>

        <Text style={styles.sectionLabel}>Chats · {sessions.length}</Text>

        <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {sessions.length === 0 ? (
            <Text style={styles.emptyText}>{query ? "No chats match that search." : "No chats yet. Ask something to start one."}</Text>
          ) : (
            sessions.map((session) => {
              const active = session.id === state.activeId;
              return (
                <Pressable
                  key={session.id}
                  style={[styles.sessionRow, active && styles.sessionActive]}
                  onPress={() => selectSession(session.id)}
                  onLongPress={() => askDelete(session.id, session.title)}
                >
                  <Text style={[styles.sessionTitle, active && { color: colors.text }]} numberOfLines={1}>
                    {session.title || "New session"}
                  </Text>
                  {active ? (
                    <Pressable
                      hitSlop={8}
                      onPress={() => askDelete(session.id, session.title)}
                      style={{ padding: 3 }}
                    >
                      <MoreHorizontal size={16} color={colors.text3} />
                    </Pressable>
                  ) : null}
                </Pressable>
              );
            })
          )}
        </ScrollView>

        <View style={styles.footer}>
          <Pressable
            style={styles.account}
            onPress={() => {
              setSidebarOpen(false);
              openSettings();
            }}
          >
            <View style={[styles.dot, { backgroundColor: configured ? colors.ok : colors.text4 }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.accountName} numberOfLines={1}>
                {activeProvider.name}
              </Text>
              <Text style={styles.accountModel} numberOfLines={1}>
                {configured ? prettyModel(settings.defaultModel) || settings.defaultModel : "No provider connected"}
              </Text>
            </View>
            <ChevronRight size={14} color={colors.text4} />
          </Pressable>
          <Pressable
            style={styles.syncRow}
            onPress={() => {
              setSidebarOpen(false);
              openSettings();
            }}
          >
            <View
              style={[
                styles.dot,
                {
                  backgroundColor:
                    syncStatus === "connected"
                      ? colors.ok
                      : syncStatus === "connecting"
                        ? colors.warn
                        : sync.token
                          ? colors.text3
                          : colors.text4,
                },
              ]}
            />
            <Text style={styles.syncText} numberOfLines={1}>
              {syncText}
            </Text>
          </Pressable>
          <Pressable
            style={styles.settingsBtn}
            onPress={() => {
              setSidebarOpen(false);
              setProjectsOpen(true);
            }}
          >
            <Folder size={15} color={colors.text2} />
            <Text style={styles.settingsText}>
              Projects{state.projects.length ? ` · ${state.projects.length}` : ""}
            </Text>
          </Pressable>
          <Pressable
            style={styles.settingsBtn}
            onPress={() => {
              setSidebarOpen(false);
              openSettings();
            }}
          >
            <SettingsIcon size={15} color={colors.text2} />
            <Text style={styles.settingsText}>Settings</Text>
          </Pressable>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.backdrop },
  panel: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    maxWidth: 322,
    backgroundColor: "#19191a",
    borderRightWidth: 1,
    borderRightColor: colors.line,
    paddingHorizontal: 12,
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4, marginBottom: 14 },
  brand: { color: colors.text, fontSize: 16.5, fontWeight: "700", letterSpacing: -0.2 },
  brandTag: {
    color: colors.text4,
    fontSize: 10.5,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
    overflow: "hidden",
  },
  newChat: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.raised,
    borderRadius: radius.md,
    paddingHorizontal: 11,
    paddingVertical: 10,
    marginBottom: 10,
  },
  newChatText: { color: colors.text, fontSize: 13.5, fontWeight: "500" },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 36,
    marginBottom: 12,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: 13, paddingVertical: 0 },
  sectionLabel: {
    color: colors.text4,
    fontSize: 10.5,
    fontWeight: "600",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    paddingHorizontal: 4,
    marginBottom: 6,
  },
  emptyText: { color: colors.text3, fontSize: 12.5, lineHeight: 18, paddingHorizontal: 4, paddingVertical: 8 },
  sessionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 10,
    marginBottom: 2,
  },
  sessionActive: {
    backgroundColor: colors.sel,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  sessionTitle: { flex: 1, color: colors.text2, fontSize: 13.5 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: 10, marginTop: 6 },
  account: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 4,
    paddingVertical: 6,
    borderRadius: 10,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  accountName: { color: colors.text2, fontSize: 13, fontWeight: "500" },
  accountModel: { color: colors.text3, fontSize: 11.5, marginTop: 1 },
  syncRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4, paddingVertical: 6 },
  syncText: { color: colors.text3, fontSize: 12, flex: 1 },
  settingsBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 4,
    paddingVertical: 9,
    marginTop: 2,
  },
  settingsText: { color: colors.text2, fontSize: 13 },
});
