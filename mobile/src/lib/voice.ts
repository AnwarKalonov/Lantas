import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import * as Speech from "expo-speech";
import { File, Paths } from "expo-file-system";
import { apiKeyOf, getProvider, httpFetch, resolveBase } from "./providers";
import type { ProviderId, Settings } from "./types";
import { errorText } from "./util";

/**
 * Voice for chat: the phone's own text-to-speech, or an OpenAI-compatible
 * speech API (OpenAI, Groq, or a custom server) for speaking and dictation.
 */

let player: AudioPlayer | null = null;

export function stopSpeaking(): void {
  try {
    Speech.stop();
  } catch {
    /* nothing speaking */
  }
  if (player) {
    try {
      player.pause();
      player.remove();
    } catch {
      /* already gone */
    }
    player = null;
  }
}

/** Plain words from a markdown reply, so links and code are not read aloud. */
export function speechText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " Code block. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^[#>\-*+\d.\s]+/gm, "")
    .replace(/[*_~|]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 4000);
}

interface VoiceApi {
  base: string;
  key: string;
}

/** The provider key and address used for voice when the API engine is chosen. */
export function voiceApi(settings: Settings): VoiceApi | null {
  const choice = settings.voice.apiProvider;
  const id: ProviderId = choice === "custom" ? "custom" : choice;
  const config = settings.providers[id];
  if (!config) return null;
  const meta = getProvider(id);
  const base = resolveBase(config, meta);
  if (!base) return null;
  const key = apiKeyOf(config);
  if (meta.needsKey && !key) return null;
  return { base, key };
}

function systemSpeak(text: string, settings: Settings): void {
  const voice = settings.voice;
  Speech.speak(text, {
    language: voice.language || "en-US",
    rate: Math.max(0.5, Math.min(1.7, voice.rate || 1)),
    pitch: Math.max(0.5, Math.min(2, voice.pitch || 1)),
  });
}

/** Speaks the reply with the chosen engine. Falls back to the system voice. */
export async function speakReply(text: string, settings: Settings): Promise<"system" | "api"> {
  const clean = speechText(text);
  if (!clean) return settings.voice.engine;
  stopSpeaking();
  if (settings.voice.engine === "api") {
    const api = voiceApi(settings);
    if (api) {
      try {
        const response = await httpFetch(`${api.base}/audio/speech`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(api.key ? { authorization: `Bearer ${api.key}` } : {}),
          },
          body: JSON.stringify({
            model: settings.voice.ttsModel || "gpt-4o-mini-tts",
            voice: settings.voice.ttsVoice || "alloy",
            input: clean,
            response_format: "mp3",
          }),
        });
        if (!response.ok) throw new Error(`The speech API answered ${response.status}.`);
        const buffer = await response.arrayBuffer();
        if (!buffer || buffer.byteLength < 200) throw new Error("The speech API returned no audio.");
        const file = new File(Paths.cache, `lantas-speech-${Date.now()}.mp3`);
        if (file.exists) file.delete();
        file.create({ overwrite: true });
        await file.write(new Uint8Array(buffer));
        await setAudioModeAsync({ playsInSilentMode: true });
        const created = createAudioPlayer(file.uri);
        player = created;
        created.play();
        return "api";
      } catch {
        /* fall back to the phone's own voice */
      }
    }
  }
  systemSpeak(clean, settings);
  return "system";
}

/** Turns a recorded audio file into text with the speech API. */
export async function transcribeAudio(uri: string, settings: Settings): Promise<string> {
  const api = voiceApi(settings);
  if (!api) {
    throw new Error(
      "Voice input needs a speech API key. Open Settings → Voice, pick OpenAI, Groq or a custom server, and add its key there. Your keyboard's own microphone also works.",
    );
  }
  const form = new FormData();
  try {
    const file = new File(uri);
    form.append("file", file as unknown as Blob, uri.split("/").pop() || "voice.m4a");
  } catch (error) {
    throw new Error(`Could not read the recording: ${errorText(error)}`);
  }
  form.append("model", settings.voice.sttModel || "whisper-1");
  form.append("response_format", "json");
  const response = await httpFetch(`${api.base}/audio/transcriptions`, {
    method: "POST",
    headers: api.key ? { authorization: `Bearer ${api.key}` } : undefined,
    body: form,
  });
  const text = await response.text();
  if (!response.ok) {
    let detail = text.slice(0, 300);
    try {
      const data = JSON.parse(text);
      detail = data?.error?.message ?? data?.error ?? detail;
    } catch {
      /* plain text error */
    }
    throw new Error(`The speech API answered ${response.status}: ${detail}`);
  }
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* plain text */
  }
  const words = String(parsed?.text ?? text ?? "").trim();
  if (!words) throw new Error("The speech API returned no words.");
  return words;
}
