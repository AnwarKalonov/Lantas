import React from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Check, Settings2, X } from "lucide-react-native";
import { isConfigured, prettyModel } from "../lib/providers";
import { PROVIDERS } from "../lib/providersData";
import { useStore } from "../lib/store";
import { colors, radius } from "../theme";

/** Bottom sheet listing every configured provider and its models. */
export function ModelPickerSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { state, updateSettings, setSettingsOpen } = useStore();
  const settings = state.settings;
  const configured = PROVIDERS.filter((meta) => isConfigured(meta.id, settings.providers[meta.id]));

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdropWrap}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={styles.title}>Model</Text>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={10}>
              <X size={18} color={colors.text2} />
            </Pressable>
          </View>
          <ScrollView style={styles.list} contentContainerStyle={{ paddingBottom: 18 }}>
            {configured.length === 0 ? (
              <View style={styles.empty}>
                <Text style={styles.emptyText}>
                  No provider is connected. Add an API key in Settings, or pair with your computer to
                  copy the keys from Lantas desktop.
                </Text>
              </View>
            ) : (
              configured.map((meta) => {
                const config = settings.providers[meta.id];
                const models = config.models.length ? config.models : meta.models;
                return (
                  <View key={meta.id} style={styles.group}>
                    <Text style={styles.groupTitle}>{meta.name}</Text>
                    {models.length === 0 ? (
                      <Text style={styles.noModels}>Add a model id in the model field below, or test the connection in Settings.</Text>
                    ) : null}
                    {models.map((model) => {
                      const selected =
                        settings.defaultProvider === meta.id && settings.defaultModel === model;
                      return (
                        <Pressable
                          key={`${meta.id}:${model}`}
                          style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.raised2 }]}
                          onPress={() => {
                            updateSettings({ defaultProvider: meta.id, defaultModel: model });
                            onClose();
                          }}
                        >
                          <Text style={[styles.rowText, selected && { color: colors.text }]} numberOfLines={1}>
                            {prettyModel(model)}
                          </Text>
                          {selected ? <Check size={16} color={colors.brand} /> : null}
                        </Pressable>
                      );
                    })}
                  </View>
                );
              })
            )}
            <Pressable
              style={styles.manage}
              onPress={() => {
                onClose();
                setSettingsOpen(true);
              }}
            >
              <Settings2 size={15} color={colors.text2} />
              <Text style={styles.manageText}>Manage providers</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdropWrap: { flex: 1, justifyContent: "flex-end" },
  backdrop: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.backdrop },
  sheet: {
    backgroundColor: colors.overlay,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    maxHeight: "78%",
    paddingTop: 8,
  },
  handle: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.lineStrong,
    marginBottom: 6,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  title: { color: colors.text, fontSize: 16, fontWeight: "600" },
  closeBtn: { padding: 4 },
  list: { paddingHorizontal: 8 },
  group: { marginBottom: 8 },
  groupTitle: {
    color: colors.text4,
    fontSize: 11.5,
    fontWeight: "600",
    letterSpacing: 0.4,
    textTransform: "uppercase",
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 4,
  },
  noModels: { color: colors.text3, fontSize: 12.5, paddingHorizontal: 10, paddingVertical: 6 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 11,
    borderRadius: radius.md,
    gap: 10,
  },
  rowText: { flex: 1, color: colors.text2, fontSize: 14 },
  empty: { padding: 18 },
  emptyText: { color: colors.text3, fontSize: 13.5, lineHeight: 20 },
  manage: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 8,
    marginHorizontal: 6,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
  },
  manageText: { color: colors.text2, fontSize: 13.5 },
});
