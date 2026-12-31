import { useEffect, useMemo, useState } from "react";
import { inTauri, notchSetShortcuts } from "../lib/native";
import { useStore } from "../lib/store";
import {
  KEYBIND_ACTIONS,
  KEYBIND_GROUPS,
  defaultKeybinds,
  formatAccelerator,
  isModifierKey,
  keybindLabel,
  loadKeybinds,
  parseAccelerator,
  saveKeybinds,
  sameAccelerator,
  subscribeKeybinds,
  type KeybindAction,
  type KeybindMap,
} from "../lib/keybinds";
import { Icon } from "./Icons";
import "../styles-keybinds.css";

/** These two live in the main settings store because the notch helper reads them. */
const NOTCH_VALUES: Record<string, "shortcut" | "chatShortcut"> = {
  "notch.toggle": "shortcut",
  "notch.sidechat": "chatShortcut",
};

export function KeybindsPanel() {
  const { state, setSettings, notify } = useStore();
  const notch = state.settings.notch;
  const [saved, setSaved] = useState<KeybindMap>(() => loadKeybinds());
  const [query, setQuery] = useState("");
  const [recording, setRecording] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => subscribeKeybinds(setSaved), []);

  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(null), 3200);
    return () => window.clearTimeout(timer);
  }, [note]);

  const valueOf = (action: KeybindAction, from: KeybindMap = saved, notchNow = notch): string => {
    const field = NOTCH_VALUES[action.id];
    if (field) return notchNow[field] ?? action.defaultAccelerator;
    return from[action.id] ?? action.defaultAccelerator;
  };

  /** Saves one or more bindings at once, including swapped conflicts. */
  const applyChanges = (changes: Record<string, string>) => {
    const nextMap: KeybindMap = { ...saved };
    const nextNotch = { ...notch };
    let notchChanged = false;
    for (const [id, value] of Object.entries(changes)) {
      nextMap[id] = value;
      const field = NOTCH_VALUES[id];
      if (field) {
        nextNotch[field] = value;
        notchChanged = true;
      }
    }
    // Store the effective values (notch rows included) so matching stays in step.
    for (const action of KEYBIND_ACTIONS) nextMap[action.id] = valueOf(action, nextMap, nextNotch);
    saveKeybinds(nextMap);
    setSaved(nextMap);
    if (notchChanged) {
      setSettings({ notch: nextNotch });
      if (inTauri()) {
        void notchSetShortcuts(nextNotch.shortcut, nextNotch.chatShortcut)
          .then((ok) => {
            if (!ok) {
              notify("Saved here. Restart the notch helper if the old shortcut still answers.", "error");
            }
          })
          .catch(() => undefined);
      }
    }
  };

  useEffect(() => {
    if (!recording) return;
    const action = KEYBIND_ACTIONS.find((entry) => entry.id === recording);
    if (!action) return;
    const isNotch = Boolean(NOTCH_VALUES[action.id]);

    const capture = (event: KeyboardEvent) => {
      // Wait for the real key: a bare ⌘ or ⌥ press must not end recording.
      if (isModifierKey(event.key)) return;
      event.preventDefault();
      event.stopPropagation();

      // Escape cancels, unless this action is allowed to use bare keys (Stop = Escape).
      if (event.key === "Escape" && !action.allowPlain) {
        setRecording(null);
        setError(null);
        return;
      }

      const mod = event.metaKey || event.ctrlKey || event.altKey || event.shiftKey;
      // Backspace or Delete without modifiers clears the binding.
      if (!mod && (event.key === "Backspace" || event.key === "Delete") && !action.allowPlain) {
        if (isNotch) {
          setError("The notch shortcuts need a modifier (⌘, ⌥, ⌃ or ⇧) plus a key.");
          return;
        }
        const previous = valueOf(action);
        applyChanges({ [action.id]: "" });
        setRecording(null);
        setError(null);
        setNote(`${action.label}: cleared${previous ? ` (was ${keybindLabel(previous)})` : ""}.`);
        return;
      }

      const accelerator = formatAccelerator(event, Boolean(action.allowPlain));
      if (!accelerator) {
        if (action.allowPlain) setError("That key cannot be used here. Try another one.");
        else setError("Use a modifier (⌘, ⌥, ⌃ or ⇧) plus a key.");
        return;
      }
      const parsed = parseAccelerator(accelerator);
      if (isNotch && parsed && !parsed.mods.cmd && !parsed.mods.ctrl && !parsed.mods.alt && !parsed.mods.shift) {
        setError("The notch shortcuts need a modifier (⌘, ⌥, ⌃ or ⇧) plus a key.");
        return;
      }

      const previous = valueOf(action);
      if (sameAccelerator(previous, accelerator)) {
        setRecording(null);
        setError(null);
        return;
      }

      const clash = KEYBIND_ACTIONS.find(
        (other) =>
          other.id !== action.id &&
          valueOf(other) &&
          sameAccelerator(valueOf(other), accelerator),
      );

      if (clash) {
        const changes: Record<string, string> = { [action.id]: accelerator };
        // Swap: the other action takes the combination this one used to have.
        changes[clash.id] = previous;
        applyChanges(changes);
        setRecording(null);
        setError(null);
        setNote(
          previous
            ? `${action.label} is now ${keybindLabel(accelerator)}. ${clash.label} moved to ${keybindLabel(previous)}.`
            : `${action.label} is now ${keybindLabel(accelerator)}. ${clash.label} was cleared.`,
        );
        return;
      }

      applyChanges({ [action.id]: accelerator });
      setRecording(null);
      setError(null);
      setNote(`${action.label} is now ${keybindLabel(accelerator)}.`);
    };

    window.addEventListener("keydown", capture, true);
    return () => window.removeEventListener("keydown", capture, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, saved, notch.shortcut, notch.chatShortcut]);

  const changed = (action: KeybindAction) => {
    const value = valueOf(action);
    return value !== action.defaultAccelerator;
  };

  const resetOne = (action: KeybindAction) => {
    applyChanges({ [action.id]: action.defaultAccelerator });
    setError(null);
    setNote(`${action.label} is back to ${keybindLabel(action.defaultAccelerator)}.`);
  };

  const resetAll = () => {
    const defaults = defaultKeybinds();
    const nextNotch = {
      ...notch,
      shortcut: defaults["notch.toggle"],
      chatShortcut: defaults["notch.sidechat"],
    };
    saveKeybinds(defaults);
    setSaved(defaults);
    setSettings({ notch: nextNotch });
    if (inTauri()) void notchSetShortcuts(nextNotch.shortcut, nextNotch.chatShortcut).catch(() => undefined);
    setRecording(null);
    setError(null);
    setNote("All keybinds are back to their defaults.");
  };

  const needle = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!needle) return KEYBIND_ACTIONS;
    return KEYBIND_ACTIONS.filter((action) => {
      const label = keybindLabel(valueOf(action));
      return (
        action.label.toLowerCase().includes(needle) ||
        action.description.toLowerCase().includes(needle) ||
        action.group.toLowerCase().includes(needle) ||
        label.toLowerCase().includes(needle)
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needle, saved, notch.shortcut, notch.chatShortcut]);

  const groups = KEYBIND_GROUPS.map((group) => ({
    group,
    actions: filtered.filter((action) => action.group === group),
  })).filter((entry) => entry.actions.length > 0);

  const recordingAction = recording ? KEYBIND_ACTIONS.find((entry) => entry.id === recording) : null;
  const anyChanged = KEYBIND_ACTIONS.some((action) => changed(action));

  return (
    <section className="settings-section keybinds-panel">
      <div className="keybinds-head">
        <div>
          <h2>Keybinds</h2>
          <p className="settings-lede">
            Click a key to record a new combination. Esc cancels. Backspace clears it. If
            another action already uses the keys, the two swap places. Changes apply right
            away and save on this Mac.
          </p>
        </div>
        <button
          type="button"
          className="button-quiet"
          onClick={resetAll}
          disabled={!anyChanged}
        >
          Reset all
        </button>
      </div>

      <div className="keybinds-tools">
        <div className="settings-search keybinds-search">
          <Icon name="search" size={13} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a keybind"
            aria-label="Find a keybind"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label="Clear search">
              <Icon name="close" size={11} />
            </button>
          )}
        </div>
      </div>

      {recordingAction && (
        <p className="keybinds-note" role="status">
          Press the keys for “{recordingAction.label}” now.
          {recordingAction.allowPlain ? " A bare key is allowed here." : " Use ⌘, ⌥, ⌃ or ⇧ plus a key."} Esc cancels.
        </p>
      )}
      {error && (
        <p className="keybinds-error" role="alert">
          {error}
        </p>
      )}
      {note && !error && !recordingAction && (
        <p className="keybinds-note" role="status">
          {note}
        </p>
      )}

      {groups.length === 0 && (
        <p className="keybinds-empty">No keybind matches “{query.trim()}”.</p>
      )}

      {groups.map(({ group, actions }) => (
        <div className="keybinds-group" key={group}>
          <h3 className="keybinds-group-title">{group}</h3>
          <div className="keybind-table">
            {actions.map((action) => {
              const value = valueOf(action);
              const isRecording = recording === action.id;
              return (
                <div className="keybind-row" key={action.id}>
                  <span className="keybind-text">
                    <span className="keybind-action">{action.label}</span>
                    <span className="keybind-desc">{action.description}</span>
                  </span>
                  <span className="keybind-controls">
                    <button
                      type="button"
                      className={
                        "keybind-key" +
                        (isRecording ? " is-recording" : "") +
                        (!value && !isRecording ? " is-unset" : "")
                      }
                      onClick={() => {
                        setError(null);
                        setNote(null);
                        setRecording(isRecording ? null : action.id);
                      }}
                      aria-label={`Change the keys for ${action.label}`}
                      title={value ? "Click, then press new keys" : "Click, then press keys to set"}
                    >
                      {isRecording ? "Press keys…" : keybindLabel(value)}
                    </button>
                    <button
                      type="button"
                      className="keybind-reset"
                      onClick={() => resetOne(action)}
                      disabled={!changed(action)}
                      title={`Reset to ${keybindLabel(action.defaultAccelerator)}`}
                    >
                      Reset
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <p className="keybinds-note">
        Lantas Live keybinds are sent to Lantas Live automatically. Notch keybinds match the
        Notch settings page, so changing either one updates both.
      </p>
    </section>
  );
}
