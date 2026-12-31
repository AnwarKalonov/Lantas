import { useState } from "react";
import { useReducedMotion } from "motion/react";
import { useStore } from "../lib/store";
import type { Attachment } from "../lib/types";
import { LANTAS_STARTER_PROMPTS } from "../lib/assistant-ui/suggestions";
import { DEMO, DEMO_SUGGESTIONS } from "../lib/demo";
import { isConfigured, prettyModel } from "../lib/providers";
import { Composer } from "./Composer";
import type { CompareSetupProps } from "./CompareSetup";
import { Mascot } from "./Mascot";
import { Icon, type IconName } from "./Icons";
import BlurText from "./bits/BlurText";
import FadeContent from "./bits/FadeContent";
import Magnet from "./bits/Magnet";
import ShinyText from "./bits/ShinyText";
import SpotlightCard from "./bits/SpotlightCard";

/** guides/suggestions — starter prompts for an empty thread. */
const SUGGESTION_ICONS: IconName[] = ["compass", "wrench", "diff", "clock", "file", "folder"];
const SUGGESTIONS = (DEMO ? DEMO_SUGGESTIONS : LANTAS_STARTER_PROMPTS).map((item, index) => ({
  title: item.title,
  body: "body" in item ? item.body : item.label,
  prompt: item.prompt,
  icon: SUGGESTION_ICONS[index % SUGGESTION_ICONS.length],
}));

interface HomeProps {
  onSend: (
    text: string,
    attachments?: Attachment[],
    options?: { spoken?: boolean; voiceCall?: boolean },
  ) => void;
  onOpenSettings: () => void;
  compare?: CompareSetupProps | null;
}

export function Home({ onSend, onOpenSettings, compare }: HomeProps) {
  const { state, setSettings } = useStore();
  const [typing, setTyping] = useState(false);
  const reduceMotion = useReducedMotion();
  const configured = isConfigured(
    state.settings.defaultProvider,
    state.settings.providers[state.settings.defaultProvider],
  );

  return (
    <div className="home">
      <div className="home-inner">
        <div className="home-head">
          <Magnet
            className="home-magnet"
            padding={44}
            magnetStrength={2.4}
            maxOffset={8}
            disabled={!!reduceMotion}
          >
            <Mascot
              expression={typing ? "input" : "idle"}
              size={84}
              className="home-mascot"
              label="Lantas"
            />
          </Magnet>
          <div className="home-title" role="heading" aria-level={1}>
            <BlurText
              text="Ask, build or browse"
              animateBy="words"
              direction="top"
              delay={55}
              stepDuration={0.34}
              threshold={0}
              className="home-title-text"
            />
          </div>
          <p className="home-line">
            One thread for the folder, the screen and the page in front of you.
          </p>
        </div>

        <FadeContent trigger="mount" duration={420} blur={6} delay={40} className="home-composer">
        <Composer
          variant="home"
          agent={state.settings.defaultAgent}
          provider={state.settings.defaultProvider}
          model={state.settings.defaultModel}
          onAgentChange={(agent) => setSettings({ defaultAgent: agent })}
          onModelChange={(provider, model) =>
            setSettings({ defaultProvider: provider, defaultModel: model })
          }
          onOpenProviders={onOpenSettings}
          onSend={onSend}
          onTyping={setTyping}
          compare={compare}
        />
        </FadeContent>

        <div className="suggestions">
          {SUGGESTIONS.map((item, index) => (
            <FadeContent
              key={item.title}
              trigger="mount"
              duration={380}
              blur={5}
              delay={120 + index * 70}
              className="suggestion-cell"
            >
              <SpotlightCard
                className="suggestion-spot"
                spotlightColor="var(--brand)"
                intensity={0.42}
                spotlightSize={240}
                proximity={0}
                borderGlow={0.5}
              >
                <button
                  type="button"
                  className="suggestion"
                  onClick={() => onSend(item.prompt)}
                  title={item.body}
                >
                  <span className="suggestion-icon">
                    <Icon name={item.icon} size={15} />
                  </span>
                  <span className="suggestion-title">{item.title}</span>
                </button>
              </SpotlightCard>
            </FadeContent>
          ))}
        </div>

        <div className="home-foot">
          <span className="home-foot-item">
            <Icon name="folder" size={13} /> {state.workspaceName || "No folder open"}
          </span>
          {state.workspaceName ? (
            <span className="home-foot-item">
              <Icon name="branch" size={13} /> main
            </span>
          ) : null}
          <span className="home-foot-spacer" />
          <span className="home-foot-item">
            <span className={`status-dot ${configured ? "is-ok" : "is-idle"}`} aria-hidden="true" />
            <ShinyText
              text={configured ? prettyModel(state.settings.defaultModel) : "No provider connected"}
              trigger="hover"
              shineColor="var(--brand)"
              speed={5}
              shineWidth={70}
              className="home-foot-model"
            />
          </span>
        </div>
      </div>
    </div>
  );
}
