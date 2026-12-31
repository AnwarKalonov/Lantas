import { useEffect, useState } from "react";
import BlurText from "./bits/BlurText";
import FadeContent from "./bits/FadeContent";
import CountUp from "./bits/CountUp";
import SpotlightCard from "./bits/SpotlightCard";
import ClickSpark from "./bits/ClickSpark";
import Magnet from "./bits/Magnet";
import ShinyText from "./bits/ShinyText";
import DecryptedText from "./bits/DecryptedText";
import AnimatedList from "./bits/AnimatedList";
import StarBorder from "./bits/StarBorder";
import TrueFocus from "./bits/TrueFocus";
import GradientText from "./bits/GradientText";
import { APP_VERSION } from "../lib/updates";
import "../styles-bits.css";

type Theme = "light" | "dark";

interface CellProps {
  name: string;
  note: string;
  children: React.ReactNode;
  wide?: boolean;
}

function Cell({ name, note, children, wide }: CellProps) {
  return (
    <section className={`bits-cell${wide ? " bits-cell--wide" : ""}`}>
      <header className="bits-cell__head">
        <h2>{name}</h2>
        <p>{note}</p>
      </header>
      <div className="bits-cell__stage">{children}</div>
    </section>
  );
}

const LIST_ITEMS = [
  { title: "Split chats from projects", description: "Threads follow the folder", meta: "now" },
  { title: "Read the failing test", description: "src/lib/agent.test.ts", meta: "2m" },
  { title: "Build the site", description: "vite build, exit 0", meta: "9m" },
  { title: "Connect a model", description: "Anthropic, key saved", meta: "1h" },
  { title: "Screen control", description: "Accessibility granted", meta: "1d" }
];

/**
 * The React Bits bench. Every component the app can use, on the app's own
 * tokens, so a person can judge each one in light and dark before it lands.
 * Open with /?lab=bits.
 */
export function BitsLab() {
  const [theme, setTheme] = useState<Theme>(() =>
    (localStorage.getItem("lantas-lab-theme") as Theme) || "dark"
  );
  const [round, setRound] = useState(0);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("lantas-lab-theme", theme);
  }, [theme]);

  return (
    <div className="bits-lab">
      <header className="bits-lab__bar">
        <div>
          <p className="bits-lab__eyebrow">Lantas · React Bits</p>
          <h1>Twelve components, on our tokens.</h1>
        </div>
        <div className="bits-lab__tools">
          <button type="button" className="bits-btn" onClick={() => setRound(n => n + 1)}>
            Replay all
          </button>
          <button
            type="button"
            className="bits-btn"
            onClick={() => setTheme(t => (t === "dark" ? "light" : "dark"))}
          >
            {theme === "dark" ? "Light" : "Dark"}
          </button>
        </div>
      </header>

      <div className="bits-grid" key={round}>
        <Cell name="BlurText" note="Words resolve out of blur. Home title, empty states.">
          <BlurText
            text="One thread for the work in front of you."
            className="bits-blur"
            animateBy="words"
            delay={90}
            stepDuration={0.32}
            color="var(--text)"
          />
        </Cell>

        <Cell name="TrueFocus" note="A bracket walks the words. Use once, on the home lockup.">
          <TrueFocus
            sentence="Ask, build, browse"
            borderColor="var(--accent, currentColor)"
            glowColor="transparent"
            blurAmount={4}
            focusScale={1.02}
            borderWidth={1.5}
            cornerSize={12}
            animationDuration={0.4}
            pauseBetweenAnimations={1.4}
            className="bits-focus"
          />
        </Cell>

        <Cell name="GradientText" note="A slow warm sweep across a headline.">
          <GradientText
            colors={["var(--accent)", "var(--warn)", "var(--text)"]}
            animationSpeed={9}
            variant="flow"
            glow={0}
            className="bits-gradient"
          >
            Lantas {APP_VERSION.split(".").slice(0, 2).join(".")}
          </GradientText>
        </Cell>

        <Cell name="ShinyText" note="A light passes over a quiet label.">
          <ShinyText
            text="Captured from the app, not a drawing"
            speed={3.4}
            color="var(--text-2)"
            shineColor="var(--text)"
            className="bits-shiny"
          />
        </Cell>

        <Cell name="DecryptedText" note="A path resolves like a decode. Good for a command.">
          <DecryptedText
            text="lantas --plan 'why is the build slow?'"
            animateOn="view"
            speed={38}
            maxIterations={14}
            className="bits-mono"
          />
        </Cell>

        <Cell name="CountUp" note="Numbers settle instead of snapping.">
          <p className="bits-number">
            <CountUp to={17} duration={1.2} suffix=" avatars" className="bits-number__value" />
          </p>
        </Cell>

        <Cell name="StarBorder" note="A warm trail around the primary button.">
          <StarBorder theme={theme} color="var(--accent)" radius={10} duration={5} glow={0.5}>
            Download for macOS
          </StarBorder>
        </Cell>

        <Cell name="Magnet" note="The primary action leans toward the pointer.">
          <Magnet padding={90} magnetStrength={3} maxOffset={9} tilt={4}>
            <button type="button" className="bits-pill">
              Start a thread
            </button>
          </Magnet>
        </Cell>

        <Cell name="ClickSpark" note="One small burst on press. Send button only.">
          <ClickSpark sparkColor="var(--accent)" sparkSize={12} sparkRadius={26} sparkCount={8} sparkWidth={1.5}>
            <button type="button" className="bits-pill bits-pill--ghost">
              Press me
            </button>
          </ClickSpark>
        </Cell>

        <Cell name="SpotlightCard" note="A warm light follows the pointer over a card.">
          <SpotlightCard
            theme={theme}
            className="bits-spot"
            spotlightColor="var(--warn)"
            intensity={0.16}
            spotlightSize={260}
            borderGlow={0.5}
            grain={0.08}
          >
            <strong>Connect a provider</strong>
            <span>Paste a key. Test it. Fetch the models.</span>
          </SpotlightCard>
        </Cell>

        <Cell name="FadeContent" note="Sections arrive once, with a little blur.">
          <FadeContent trigger="mount" delay={0.1} duration={0.7} blur={5}>
            <div className="bits-card">A settings section, revealed on mount.</div>
          </FadeContent>
        </Cell>

        <Cell name="AnimatedList" note="Rows settle in with a spring. Sidebar threads." wide>
          <AnimatedList
            items={LIST_ITEMS}
            theme={theme}
            width={480}
            maxHeight={300}
            radius={12}
            frame={false}
            showGradients
          />
        </Cell>
      </div>
    </div>
  );
}
