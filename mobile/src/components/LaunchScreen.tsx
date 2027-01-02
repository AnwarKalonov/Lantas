import React, { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import * as SplashScreen from "expo-splash-screen";
import { colors } from "../theme";

/** The Lantas mark from the desktop app: cream pixel art on the dark canvas. */
const BRAND_LOGO = require("../../assets/logo-mark.png");
const MIN_MS = 1800;

/**
 * The animated launch screen. The native splash shows the same mark, then this
 * overlay takes over: the mark springs in, a thin ring pulses out, the title
 * rises and a hairline bar fills. It fades away once the store is hydrated and
 * at least MIN_MS has passed, so the reveal never flashes.
 */
export function LaunchScreen({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const fade = useRef(new Animated.Value(1)).current;
  const markOpacity = useRef(new Animated.Value(0)).current;
  const markScale = useRef(new Animated.Value(0.7)).current;
  const halo = useRef(new Animated.Value(0)).current;
  const title = useRef(new Animated.Value(0)).current;
  const bar = useRef(new Animated.Value(0)).current;

  const readyRef = useRef(ready);
  readyRef.current = ready;
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const startedAt = Date.now();
    void SplashScreen.hideAsync().catch(() => undefined);

    Animated.parallel([
      Animated.timing(markOpacity, {
        toValue: 1,
        duration: 380,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.spring(markScale, { toValue: 1, friction: 6.5, tension: 70, useNativeDriver: true }),
      Animated.sequence([
        Animated.delay(150),
        Animated.timing(title, {
          toValue: 1,
          duration: 440,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
      Animated.timing(bar, {
        toValue: 1,
        duration: MIN_MS * 0.82,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
    ]).start();

    const haloLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(halo, { toValue: 1, duration: 1200, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(halo, { toValue: 0, duration: 0, useNativeDriver: true }),
      ]),
    );
    haloLoop.start();

    let closing = false;
    const tick = setInterval(() => {
      if (closing || !readyRef.current || Date.now() - startedAt < MIN_MS) return;
      closing = true;
      clearInterval(tick);
      Animated.timing(fade, {
        toValue: 0,
        duration: 340,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }).start(() => {
        haloLoop.stop();
        doneRef.current();
      });
    }, 70);

    return () => {
      clearInterval(tick);
      haloLoop.stop();
    };
  }, [bar, fade, halo, markOpacity, markScale, title]);

  const titleShift = title.interpolate({ inputRange: [0, 1], outputRange: [10, 0] });
  const haloScale = halo.interpolate({ inputRange: [0, 1], outputRange: [0.72, 1.35] });
  const haloOpacity = halo.interpolate({ inputRange: [0, 1], outputRange: [0.5, 0] });
  const barWidth = bar.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] });

  return (
    <Animated.View style={[styles.root, { opacity: fade }]} pointerEvents="auto">
      <View style={styles.center}>
        <View style={styles.markWrap}>
          <Animated.View style={[styles.halo, { opacity: haloOpacity, transform: [{ scale: haloScale }] }]} />
          <Animated.Image
            source={BRAND_LOGO}
            style={[styles.mark, { opacity: markOpacity, transform: [{ scale: markScale }] }]}
            resizeMode="contain"
          />
        </View>
        <Animated.View style={{ opacity: title, transform: [{ translateY: titleShift }], alignItems: "center" }}>
          <Text style={styles.title}>Lantas</Text>
          <Text style={styles.sub}>Starting up</Text>
        </Animated.View>
        <View style={styles.track}>
          <Animated.View style={[styles.fill, { width: barWidth }]} />
        </View>
      </View>
      <Text style={styles.foot}>for Android</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.bg,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 100,
    elevation: 100,
  },
  center: { alignItems: "center", justifyContent: "center" },
  markWrap: { width: 150, height: 150, alignItems: "center", justifyContent: "center" },
  halo: {
    position: "absolute",
    width: 132,
    height: 132,
    borderRadius: 66,
    borderWidth: 1,
    borderColor: "rgba(235, 231, 219, 0.28)",
  },
  mark: { width: 72, height: 96 },
  title: {
    color: colors.text,
    fontSize: 23,
    fontWeight: "600",
    letterSpacing: 2.4,
    marginLeft: 2.4,
    marginTop: 6,
  },
  sub: { color: colors.text3, fontSize: 11.5, letterSpacing: 0.6, marginTop: 7 },
  track: {
    width: 128,
    height: 2,
    borderRadius: 1,
    backgroundColor: "rgba(255,255,255,0.08)",
    overflow: "hidden",
    marginTop: 24,
  },
  fill: { height: 2, borderRadius: 1, backgroundColor: "#ebe7db" },
  foot: { position: "absolute", bottom: 34, color: colors.text4, fontSize: 11, letterSpacing: 0.5 },
});
