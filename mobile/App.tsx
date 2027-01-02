import React, { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { CameraView } from "expo-camera";
import { StoreProvider, useStore } from "./src/lib/store";
import { uiBridge } from "./src/lib/uiBridge";
import { BrowserScreen } from "./src/components/BrowserScreen";
import { ChatScreen, HomeScreen, TopBar } from "./src/components/ChatScreens";
import { ProjectsScreen } from "./src/components/ProjectsScreen";
import { SettingsScreen } from "./src/components/SettingsScreen";
import { Sidebar } from "./src/components/Sidebar";
import { colors, radius } from "./src/theme";

/** Keeps a tiny camera view mounted while the flashlight is on. */
function TorchHost() {
  const [on, setOn] = useState(false);
  useEffect(() => uiBridge.subscribeTorch(setOn), []);
  if (!on) return null;
  return <CameraView style={styles.torch} facing="back" enableTorch />;
}

function Root() {
  const { hydrated, mode, activeSession, toast, streaming } = useStore();
  const insets = useSafeAreaInsets();
  const showChat = mode === "chat";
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
        <View style={{ flex: 1 }}>
          {!hydrated ? (
            <View style={styles.loading}>
              <ActivityIndicator color={colors.text3} />
            </View>
          ) : showChat ? (
            activeSession && activeSession.messages.length > 0 ? (
              <ChatScreen />
            ) : (
              <HomeScreen />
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
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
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
