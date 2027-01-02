import type { RefObject } from "react";

export type SurfaceMode = "chat" | "browser";
export type VoiceState = "idle" | "listening" | "speaking";

/**
 * Small shared hooks between tools and the React tree: the root view for
 * screenshots, the flashlight host, voice state for the mascot, and switching
 * between Chat and Browser.
 */
class UiBridge {
  rootRef: RefObject<any> = { current: null };
  private torch = false;
  private torchListeners = new Set<(on: boolean) => void>();
  private voice: VoiceState = "idle";
  private voiceListeners = new Set<(state: VoiceState) => void>();
  private modeHandler: ((mode: SurfaceMode) => void) | null = null;

  setModeHandler(handler: ((mode: SurfaceMode) => void) | null) {
    this.modeHandler = handler;
  }

  requestMode(mode: SurfaceMode) {
    this.modeHandler?.(mode);
  }

  setTorch(on: boolean) {
    this.torch = on;
    this.torchListeners.forEach((listener) => listener(on));
  }

  torchOn(): boolean {
    return this.torch;
  }

  subscribeTorch(listener: (on: boolean) => void): () => void {
    this.torchListeners.add(listener);
    listener(this.torch);
    return () => {
      this.torchListeners.delete(listener);
    };
  }

  setVoice(state: VoiceState) {
    if (this.voice === state) return;
    this.voice = state;
    this.voiceListeners.forEach((listener) => listener(state));
  }

  voiceState(): VoiceState {
    return this.voice;
  }

  subscribeVoice(listener: (state: VoiceState) => void): () => void {
    this.voiceListeners.add(listener);
    listener(this.voice);
    return () => {
      this.voiceListeners.delete(listener);
    };
  }
}

export const uiBridge = new UiBridge();
