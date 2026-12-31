import {
  BLUEPRINT_SYSTEM,
  blueprintBrief,
  parseBlueprint,
  type AvatarBlueprint,
} from "./avatarBlueprint";
import { canSeeImages, streamChat, type ChatImage, type ChatTurn } from "./providers";
import type { ProviderConfig, ProviderId } from "./types";

export interface GenerateAvatarInput {
  provider: ProviderId;
  config: ProviderConfig;
  model: string;
  prompt: string;
  image?: ChatImage;
  signal: AbortSignal;
  onStatus?: (text: string) => void;
}

/** Ask the configured model for a mascot, and check everything it sends back. */
export async function generateMascot(input: GenerateAvatarInput): Promise<AvatarBlueprint> {
  if (!input.model.trim()) throw new Error("Pick a model first.");
  if (input.image && !canSeeImages(input.provider, input.model)) {
    throw new Error(
      "This model can't see pictures. Choose a vision model in Models, or describe the mascot instead.",
    );
  }

  const first: ChatTurn = {
    role: "user",
    content: blueprintBrief(input.prompt, Boolean(input.image)),
    images: input.image ? [input.image] : undefined,
  };

  let previous = "";
  let reason = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const messages: ChatTurn[] = [first];
    if (previous) {
      messages.push(
        { role: "assistant", content: previous.slice(0, 6000) },
        {
          role: "user",
          content: `That design could not be used: ${reason}. Return one corrected JSON object only.`,
        },
      );
      input.onStatus?.("Reshaping the mascot…");
    } else {
      input.onStatus?.("Sketching the mascot…");
    }

    let text = "";
    await streamChat({
      provider: input.provider,
      config: input.config,
      model: input.model,
      system: BLUEPRINT_SYSTEM,
      messages,
      signal: input.signal,
      onDelta: (delta) => {
        text += delta;
      },
    });

    if (!text.trim()) throw new Error("The model returned an empty design.");
    const result = parseBlueprint(text);
    if (!("error" in result)) return result;
    previous = text;
    reason = result.error;
  }

  throw new Error(`The model's design wasn't usable: ${reason}. Try again or rephrase it.`);
}
