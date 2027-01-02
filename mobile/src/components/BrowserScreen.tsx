import React, { useEffect, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { WebView as WebViewBase } from "react-native-webview";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Globe,
  Lock,
  RotateCw,
} from "lucide-react-native";
import { browser } from "../lib/browser";
import { useStore } from "../lib/store";
import { colors, radius, serifFont } from "../theme";

// react-native-webview v14 types clash with React 19 refs; runtime is unchanged.
const WebView = WebViewBase as unknown as React.ComponentType<any>;

const SUGGESTED_SITES: Array<{ label: string; url: string }> = [
  { label: "lantasapp.vercel.app", url: "https://lantasapp.vercel.app" },
  { label: "Wikipedia", url: "https://en.wikipedia.org" },
  { label: "Hacker News", url: "https://news.ycombinator.com" },
  { label: "DuckDuckGo", url: "https://duckduckgo.com" },
];

/**
 * The Lantas Browser: a real in-app WebView that the phone agent reads and
 * clicks. It stays mounted while Chat is open so browser tasks keep their
 * page, login and scroll position.
 */
export function BrowserScreen() {
  const { mode } = useStore();
  const state = useSyncExternalStore(browser.subscribe, browser.getState);
  const active = mode === "browser";
  const [draft, setDraft] = useState(state.url);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(state.url || "");
  }, [state.url, editing]);

  const go = () => {
    const value = draft.trim();
    if (!value) return;
    setEditing(false);
    void browser.navigate(value, 12000).catch(() => undefined);
  };

  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        styles.root,
        { opacity: active ? 1 : 0, zIndex: active ? 5 : -1 },
      ]}
      pointerEvents={active ? "auto" : "none"}
    >
      <View style={styles.bar}>
        <Pressable
          style={styles.barBtn}
          onPress={() => {
            void browser.back().catch(() => undefined);
          }}
        >
          <ChevronLeft size={20} color={state.canGoBack ? colors.text : colors.text4} />
        </Pressable>
        <Pressable
          style={styles.barBtn}
          onPress={() => {
            void browser.forward().catch(() => undefined);
          }}
        >
          <ChevronRight size={20} color={state.canGoForward ? colors.text : colors.text4} />
        </Pressable>
        <View style={styles.address}>
          {state.loading ? (
            <ActivityIndicator size="small" color={colors.text3} style={{ transform: [{ scale: 0.7 }] }} />
          ) : (
            <Lock size={11} color={colors.text4} />
          )}
          <TextInput
            value={draft}
            onChangeText={(text) => {
              setDraft(text);
              setEditing(true);
            }}
            onSubmitEditing={go}
            onFocus={() => setEditing(true)}
            onBlur={() => setEditing(false)}
            placeholder="Type a web address"
            placeholderTextColor={colors.text3}
            returnKeyType="go"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={styles.addressInput}
            selectionColor={colors.brand}
          />
        </View>
        <Pressable style={styles.barBtn} onPress={go}>
          <ArrowRight size={17} color={colors.text2} />
        </Pressable>
        <Pressable
          style={styles.barBtn}
          onPress={() => {
            void browser.reload().catch(() => undefined);
          }}
        >
          <RotateCw size={15} color={colors.text2} />
        </Pressable>
      </View>

      <View style={styles.webWrap}>
        {state.started ? (
          <WebView
            // A new key per address makes Android load the new page. The
            // WebView ignores source prop changes on a mounted instance.
            key={`wv-${state.navSeq}`}
            ref={browser.webRef as any}
            source={{ uri: state.sourceUrl }}
            onNavigationStateChange={browser.handleNavigation}
            onLoadEnd={browser.handleLoadEnd}
            onError={browser.handleError}
            onHttpError={browser.handleError}
            onMessage={browser.handleMessage}
            javaScriptEnabled
            domStorageEnabled
            allowsBackForwardNavigationGestures
            setSupportMultipleWindows={false}
            originWhitelist={["*"]}
            mixedContentMode="compatibility"
            style={styles.web}
            containerStyle={styles.web}
          />
        ) : null}
        {state.started && state.error ? (
          <View style={styles.errorBanner} pointerEvents="none">
            <Text style={styles.errorText}>{state.error}</Text>
          </View>
        ) : null}
        {!state.started ? (
          <View style={styles.startPage}>
            <Globe size={26} color={colors.text3} />
            <Text style={styles.startTitle}>Browser</Text>
            <Text style={styles.startLine}>
              Ask Lantas to browse, or open a page here. What you open stays in this tab.
            </Text>
            <View style={styles.startChips}>
              {SUGGESTED_SITES.map((site) => (
                <Pressable
                  key={site.url}
                  style={({ pressed }) => [styles.startChip, pressed && { backgroundColor: colors.raised2 }]}
                  onPress={() => {
                    void browser.navigate(site.url, 12000).catch(() => undefined);
                  }}
                >
                  <Text style={styles.startChipText}>{site.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: colors.bg },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingHorizontal: 6,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
    backgroundColor: colors.bg,
  },
  barBtn: { width: 30, height: 32, alignItems: "center", justifyContent: "center", borderRadius: 8 },
  address: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 34,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.raised,
    paddingHorizontal: 10,
  },
  addressInput: {
    flex: 1,
    color: colors.text,
    fontSize: 13,
    paddingVertical: 0,
  },
  webWrap: { flex: 1, backgroundColor: colors.bg },
  web: { flex: 1, backgroundColor: colors.bg },
  errorBanner: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 12,
    backgroundColor: colors.raised2,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  errorText: { color: colors.err, fontSize: 12.5, lineHeight: 17 },
  startPage: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.bg,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
  },
  startTitle: {
    fontFamily: serifFont,
    color: colors.text,
    fontSize: 26,
    fontWeight: "600",
    marginTop: 12,
  },
  startLine: {
    color: colors.text3,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: "center",
    marginTop: 8,
    maxWidth: 300,
  },
  startChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 8,
    marginTop: 20,
  },
  startChip: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.pill,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  startChipText: { color: colors.text2, fontSize: 12.5 },
});
