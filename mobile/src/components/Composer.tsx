import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { File } from "expo-file-system";
import {
  ArrowUp,
  Check,
  ChevronDown,
  FileText,
  Mic,
  Paperclip,
  Square,
  X,
} from "lucide-react-native";
import { isConfigured, prettyModel } from "../lib/providers";
import { useStore } from "../lib/store";
import type { AgentId, Attachment } from "../lib/types";
import { uiBridge } from "../lib/uiBridge";
import { errorText, uid } from "../lib/util";
import { stopSpeaking, transcribeAudio } from "../lib/voice";
import { accentColor, CHAT_SIZES, colors, radius } from "../theme";
import { ModelPickerSheet } from "./ModelPicker";

const AGENTS: Array<{ id: AgentId; name: string; hint: string }> = [
  { id: "build", name: "Build", hint: "Take actions with your phone, files and the browser" },
  { id: "plan", name: "Plan", hint: "Plan first; act only when you ask" },
  { id: "chat", name: "Chat", hint: "Answer questions without changing anything" },
];

interface ComposerProps {
  variant: "home" | "chat";
  busy?: boolean;
  onSend: (text: string, attachments: Attachment[]) => void;
  onStop?: () => void;
}

export function Composer({ variant, busy = false, onSend, onStop }: ComposerProps) {
  const { state, updateSettings, openSettings, notify } = useStore();
  const settings = state.settings;
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [agentOpen, setAgentOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const configured = isConfigured(settings.defaultProvider, settings.providers[settings.defaultProvider]);
  const agent = AGENTS.find((item) => item.id === settings.defaultAgent) ?? AGENTS[0];
  const modelLabel = configured ? prettyModel(settings.defaultModel) || settings.defaultModel : "No provider";
  const accent = accentColor(settings.accent);
  const chatSize = CHAT_SIZES[settings.chatSize] ?? CHAT_SIZES.default;

  const canSend = useMemo(() => text.trim().length > 0 || attachments.length > 0, [text, attachments]);

  const submit = () => {
    if (busy || !canSend) return;
    if (!configured) {
      notify("Connect a provider in Settings, or pair with your computer to copy its keys.");
      openSettings();
      return;
    }
    const outgoing = attachments;
    const message = text;
    setText("");
    setAttachments([]);
    onSend(message, outgoing);
  };

  const toggleMic = async () => {
    if (busy || transcribing) return;
    if (recording) {
      setRecording(false);
      uiBridge.setVoice("idle");
      try {
        await recorder.stop();
        const uri = recorder.uri;
        if (!uri) throw new Error("No recording was saved.");
        setTranscribing(true);
        const words = await transcribeAudio(uri, settings);
        if (settings.voice.autoSend && words.trim() && configured) {
          onSend(words.trim(), attachments);
          setAttachments([]);
          setText("");
        } else {
          setText((prev) => (prev.trim() ? `${prev.trim()} ${words}` : words));
        }
      } catch (error) {
        notify(errorText(error));
      } finally {
        setTranscribing(false);
        try {
          await setAudioModeAsync({ allowsRecording: false });
        } catch {
          /* audio mode reset is optional */
        }
      }
      return;
    }
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        notify("Microphone permission is needed for voice input.");
        return;
      }
      stopSpeaking();
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
      uiBridge.setVoice("listening");
    } catch (error) {
      notify(`Could not start the microphone: ${errorText(error)}`);
    }
  };

  const pickImage = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: false,
        quality: 0.65,
        base64: true,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const mime = asset.mimeType ?? "image/jpeg";
      const attachment: Attachment = {
        id: uid("att"),
        name: asset.fileName ?? "Photo",
        size: asset.fileSize ?? 0,
        kind: "image",
        uri: asset.uri,
        body: asset.base64 ? `data:${mime};base64,${asset.base64}` : undefined,
      };
      setAttachments((prev) => [...prev, attachment]);
    } catch (error) {
      notify(`Could not add the photo: ${errorText(error)}`);
    }
  };

  const pickFile = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["text/*", "application/json", "text/plain"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      if ((asset.size ?? 0) > 200_000) {
        notify("That file is too large. Pick one under 200 KB.");
        return;
      }
      const content = await new File(asset.uri).text();
      const attachment: Attachment = {
        id: uid("att"),
        name: asset.name ?? "File",
        size: asset.size ?? content.length,
        kind: "text",
        body: content.slice(0, 100_000),
      };
      setAttachments((prev) => [...prev, attachment]);
    } catch (error) {
      notify(`Could not add the file: ${errorText(error)}`);
    }
  };

  const openAttachMenu = () => {
    Alert.alert("Add to message", undefined, [
      { text: "Photo", onPress: () => void pickImage() },
      { text: "Text file", onPress: () => void pickFile() },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.box}>
        {attachments.length > 0 ? (
          <View style={styles.attachments}>
            {attachments.map((attachment) =>
              attachment.kind === "image" ? (
                <View key={attachment.id} style={styles.thumbWrap}>
                  <Image
                    source={{ uri: attachment.uri ?? attachment.body }}
                    style={styles.thumb}
                    resizeMode="cover"
                  />
                  <Pressable
                    style={styles.thumbRemove}
                    hitSlop={8}
                    onPress={() => setAttachments((prev) => prev.filter((item) => item.id !== attachment.id))}
                  >
                    <X size={11} color={colors.text} />
                  </Pressable>
                </View>
              ) : (
                <View key={attachment.id} style={styles.fileChip}>
                  <FileText size={13} color={colors.text2} />
                  <Text style={styles.fileName} numberOfLines={1}>
                    {attachment.name}
                  </Text>
                  <Pressable
                    hitSlop={8}
                    onPress={() => setAttachments((prev) => prev.filter((item) => item.id !== attachment.id))}
                  >
                    <X size={12} color={colors.text3} />
                  </Pressable>
                </View>
              ),
            )}
          </View>
        ) : null}

        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={
            recording ? "Listening… tap the stop button when you finish" : variant === "home" ? "Ask anything, or describe a task" : "Follow up..."
          }
          placeholderTextColor={recording ? colors.err : colors.text3}
          style={[styles.input, { fontSize: chatSize.text + 0.5, lineHeight: chatSize.line + 0.5 }]}
          multiline
          scrollEnabled
          maxLength={12000}
          editable={!busy && !recording}
          selectionColor={accent}
        />

        <View style={styles.row}>
          <Pressable style={styles.iconBtn} onPress={openAttachMenu} hitSlop={6} disabled={busy || recording}>
            <Paperclip size={16} color={busy || recording ? colors.text4 : colors.text2} />
          </Pressable>

          <Pressable style={styles.chip} onPress={() => setAgentOpen(true)} disabled={busy || recording}>
            <View style={[styles.dot, { backgroundColor: agent.id === "build" ? accent : colors.text3 }]} />
            <Text style={styles.chipText} numberOfLines={1}>
              {agent.name}
            </Text>
            <ChevronDown size={12} color={colors.text4} />
          </Pressable>

          <Pressable style={[styles.chip, styles.modelChip]} onPress={() => setModelOpen(true)} disabled={recording}>
            <View style={[styles.dot, { backgroundColor: configured ? colors.ok : colors.text4 }]} />
            <Text style={styles.chipText} numberOfLines={1}>
              {modelLabel}
            </Text>
            <ChevronDown size={12} color={colors.text4} />
          </Pressable>

          <View style={{ flex: 1 }} />

          <Pressable
            style={[styles.micBtn, recording && styles.micBtnOn]}
            onPress={() => void toggleMic()}
            hitSlop={6}
            disabled={busy || transcribing}
            accessibilityLabel={recording ? "Stop listening" : "Voice input"}
          >
            {transcribing ? (
              <ActivityIndicator size="small" color={colors.text2} />
            ) : recording ? (
              <Square size={11} color={colors.text} fill={colors.text} />
            ) : (
              <Mic size={17} color={busy ? colors.text4 : colors.text2} />
            )}
          </Pressable>

          {busy ? (
            <Pressable style={[styles.sendBtn, { backgroundColor: accent }]} onPress={onStop} hitSlop={6}>
              <Square size={13} color={colors.accentInk} fill={colors.accentInk} />
            </Pressable>
          ) : (
            <Pressable
              style={[styles.sendBtn, { backgroundColor: canSend ? accent : colors.raised2 }]}
              onPress={submit}
              hitSlop={6}
              disabled={!canSend}
            >
              <ArrowUp size={17} color={canSend ? colors.accentInk : colors.text4} />
            </Pressable>
          )}
        </View>
      </View>

      <Modal visible={agentOpen} transparent animationType="fade" onRequestClose={() => setAgentOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setAgentOpen(false)}>
          <View style={styles.agentSheet}>
            <Text style={styles.sheetTitle}>Agent</Text>
            {AGENTS.map((item) => {
              const selected = settings.defaultAgent === item.id;
              return (
                <Pressable
                  key={item.id}
                  style={({ pressed }) => [styles.agentRow, pressed && { backgroundColor: colors.raised2 }]}
                  onPress={() => {
                    updateSettings({ defaultAgent: item.id });
                    setAgentOpen(false);
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.agentName, selected && { color: colors.text }]}>{item.name}</Text>
                    <Text style={styles.agentHint}>{item.hint}</Text>
                  </View>
                  {selected ? <Check size={16} color={accent} /> : null}
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Modal>

      <ModelPickerSheet visible={modelOpen} onClose={() => setModelOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: "100%" },
  box: {
    backgroundColor: "#1b1b1c",
    borderColor: colors.lineStrong,
    borderWidth: 1,
    borderRadius: radius.xl,
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 9,
  },
  attachments: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 10 },
  thumbWrap: { position: "relative" },
  thumb: { width: 52, height: 52, borderRadius: 10, backgroundColor: colors.raised2 },
  thumbRemove: {
    position: "absolute",
    top: -5,
    right: -5,
    width: 19,
    height: 19,
    borderRadius: 10,
    backgroundColor: colors.raised2,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  fileChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.raised2,
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 7,
    maxWidth: 200,
  },
  fileName: { color: colors.text2, fontSize: 12, flexShrink: 1 },
  input: {
    color: colors.text,
    minHeight: 26,
    maxHeight: 150,
    paddingTop: 0,
    paddingBottom: 8,
    paddingHorizontal: 2,
    textAlignVertical: "top",
  },
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  iconBtn: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 9,
  },
  micBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.line,
  },
  micBtnOn: { backgroundColor: "#5a2320", borderColor: colors.err },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: colors.sel,
  },
  modelChip: { flexShrink: 1, minWidth: 0, maxWidth: 150 },
  chipText: { color: colors.text2, fontSize: 12.5, fontWeight: "500", flexShrink: 1 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  sendBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: colors.backdrop,
    justifyContent: "center",
    paddingHorizontal: 30,
  },
  agentSheet: {
    backgroundColor: colors.overlay,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    padding: 10,
  },
  sheetTitle: {
    color: colors.text4,
    fontSize: 11.5,
    fontWeight: "600",
    letterSpacing: 0.5,
    textTransform: "uppercase",
    paddingHorizontal: 8,
    paddingTop: 4,
    paddingBottom: 6,
  },
  agentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 10,
  },
  agentName: { color: colors.text2, fontSize: 14.5, fontWeight: "600" },
  agentHint: { color: colors.text3, fontSize: 12, marginTop: 2, lineHeight: 16 },
});
