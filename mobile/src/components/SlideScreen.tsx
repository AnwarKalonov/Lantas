import React, { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet } from "react-native";

/** Fades and lifts a full-screen page in when it mounts. */
export function SlideScreen({ children, from = 26 }: { children: React.ReactNode; from?: number }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(t, {
      toValue: 1,
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [t]);
  const translateY = t.interpolate({ inputRange: [0, 1], outputRange: [from, 0] });
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity: t, transform: [{ translateY }] }]}>
      {children}
    </Animated.View>
  );
}
