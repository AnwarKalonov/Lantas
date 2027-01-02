import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  AppState,
  BackHandler,
  DeviceEventEmitter,
  PanResponder,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { CameraView } from "expo-camera";
import { StoreProvider, useStore } from "./src/lib/store";
import { hasNativeDevice, syncNotch, takeNotchPrompt } from "./src/lib/device";
import { uiBridge } from "./src/lib/uiBridge";
import { BrowserScreen } from "./src/components/BrowserScreen";
import { ChatScreen, HomeScreen, TopBar } from "./src/components/ChatScreens";
import { LaunchScreen } from "./src/components/LaunchScreen";
import { ProjectsScreen } from "./src/components/ProjectsScreen";
import { SettingsScreen } from "./src/components/SettingsScreen";
import { Sidebar } from "./src/components/Sidebar";
import { colors, radius } from "./src/theme";

// Keep the native splash (the Lantas mark) up until the animated launch screen is mounted.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

/** Fades its children in whenever its key changes (home ↔ chat, new chat). */
function FadeIn({ children }: { children: React.ReactNode }) {
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    opacity.setValue(0);
    Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }).start();
  }, [opacity]);
  return <Animated.View style={{ flex: 1, opacity }}>{children}</Animated.View>;
}

/** Keeps a tiny camera view mounted while the flashlight is on. */
function TorchHost() {
  const [on, setOn] = useState(false);
  useEffect(() => uiBridge.subscribeTorch(setOn), []);
  if (!on) return null;
  return <CameraView style={styles.torch} facing="back" enableTorch />;
}

function Root() {
  const {
    hydrated,
    mode,
    activeSession,
    toast,
    streaming,
    state,
    sendMessage,
    setMode,
    stop,
    sidebarOpen,
    settingsOpen,
    projectsOpen,
    setSidebarOpen,
    setSettingsOpen,
    setProjectsOpen,
    goHome,
  } = useStore();
  const insets = useSafeAreaInsets();
  const [launchDone, setLaunchDone] = useState(false);
  const showChat = mode === "chat";

  // The phone's back button steps back through the app before it leaves the app:
  // sidebar → settings → projects → browser → chat → home → exit.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (sidebarOpen) {
        setSidebarOpen(false);
        return true;
      }
      if (settingsOpen) {
        setSettingsOpen(false);
        return true;
      }
      if (projectsOpen) {
        setProjectsOpen(false);
        return true;
      }
      if (mode === "browser") {
        setMode("chat");
        return true;
      }
      if (activeSession) {
        goHome();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [
    activeSession,
    goHome,
    mode,
    projectsOpen,
    setMode,
    setProjectsOpen,
    setSettingsOpen,
    setSidebarOpen,
    settingsOpen,
    sidebarOpen,
  ]);

  // Swipe right on the home or chat screen to open the left sidebar.
  const overlayOpen = useRef(false);
  overlayOpen.current = sidebarOpen || settingsOpen || projectsOpen;
  const swipePan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          !overlayOpen.current && g.dx > 18 && Math.abs(g.dx) > Math.abs(g.dy) * 1.7,
        onPanResponderRelease: (_, g) => {
          if (g.dx > 64 || g.vx > 0.4) setSidebarOpen(true);
        },
      }),
    [setSidebarOpen],
  );
  const notchOn = state.settings.notchOverlay !== false;
  const promptQueue = useRef<string[]>([]);
  const promptBusy = useRef(false);
  const [promptTick, setPromptTick] = useState(0);
  useEffect(() => {
    if (!hydrated || !hasNativeDevice()) return;
    void syncNotch(notchOn);
  }, [hydrated, notchOn]);
  useEffect(() => {
    if (!hydrated || !hasNativeDevice() || !notchOn) return;
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") void syncNotch(true);
    });
    return () => sub.remove();
  }, [hydrated, notchOn]);

  // Prompts typed in the notch AI page run through the same assistant turn as chat.
  const takePrompt = useCallback(async () => {
    if (!hydrated || !hasNativeDevice() || !notchOn) return;
    const prompt = await takeNotchPrompt();
    if (prompt) {
      promptQueue.current.push(prompt);
      setPromptTick((value) => value + 1);
    }
  }, [hydrated, notchOn]);
  useEffect(() => {
    if (!hydrated || !hasNativeDevice() || !notchOn) return;
    void takePrompt();
    const sub = DeviceEventEmitter.addListener("LantasNotchPrompt", () => {
      void takePrompt();
    });
    const stopSub = DeviceEventEmitter.addListener("LantasNotchStop", () => {
      stop();
    });
    const poll = setInterval(() => {
      void takePrompt();
    }, 2500);
    const appSub = AppState.addEventListener("change", (next) => {
      if (next === "active") void takePrompt();
    });
    return () => {
      sub.remove();
      stopSub.remove();
      clearInterval(poll);
      appSub.remove();
    };
  }, [hydrated, notchOn, takePrompt, stop]);
  useEffect(() => {
    if (!hydrated || streaming || promptBusy.current) return;
    const next = promptQueue.current.shift();
    if (!next) return;
    promptBusy.current = true;
    setMode("chat");
    void sendMessage(next).finally(() => {
      promptBusy.current = false;
      setPromptTick((value) => value + 1);
    });
  }, [hydrated, streaming, promptTick, sendMessage, setMode]);
  return (
    <View
      style={styles.root}
      ref={(view) => {
        uiBridge.rootRef.current = view;
      }}
    >
      <StatusBar style="light" />
      <View style={{ flex: 1, paddingTop: insets.top }}>
        <TopBar />
        <View style={{ flex: 1 }} {...swipePan.panHandlers}>
          {!hydrated ? (
            <View style={{ flex: 1 }} />
          ) : showChat ? (
            activeSession && activeSession.messages.length > 0 ? (
              <FadeIn key={activeSession.id}>
                <ChatScreen />
              </FadeIn>
            ) : (
              <FadeIn key="home">
                <HomeScreen />
              </FadeIn>
            )
          ) : (
            <View style={{ flex: 1 }} />
          )}
          <BrowserScreen />
        </View>
      </View>
      <Sidebar />
      <ProjectsScreen />
      <SettingsScreen />
      <TorchHost />
      {toast ? (
        <View
          style={[styles.toast, { bottom: Math.max(insets.bottom, 12) + (streaming ? 92 : 84) }]}
          pointerEvents="none"
        >
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      ) : null}
      {!launchDone ? <LaunchScreen ready={hydrated} onDone={() => setLaunchDone(true)} /> : null}
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StoreProvider>
        <Root />
      </StoreProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  torch: { position: "absolute", width: 1, height: 1, opacity: 0, bottom: 0, left: 0 },
  toast: {
    position: "absolute",
    left: 18,
    right: 18,
    alignItems: "center",
  },
  toastText: {
    backgroundColor: colors.raised2,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    color: colors.text,
    fontSize: 12.5,
    lineHeight: 17,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: radius.md,
    overflow: "hidden",
    textAlign: "center",
  },
});
