import { useState } from "react";
import type { BrandId } from "../lib/brands";
import type { NotchApprovalBubble } from "../lib/notchApproval";
import { cx } from "../lib/util";
import { BrandMark } from "./BrandMark";
import { Icon } from "./Icons";

const KNOWN_BRANDS: BrandId[] = [
  "gmail",
  "drive",
  "slack",
  "linear",
  "notion",
  "github",
  "figma",
  "vercel",
  "browser",
];

function knownBrand(value: string | undefined): BrandId | undefined {
  return KNOWN_BRANDS.includes(value as BrandId) ? (value as BrandId) : undefined;
}

/**
 * The connected-app approval bubble, like the one in the Freebuff screenshot:
 * the app mark and name, what will happen, the message fields, and Send and
 * Edit on the right. Edit turns the fields into inputs so the message can be
 * changed before it is sent. Works for every connected app: the fields come
 * from the tool call arguments.
 */
export function ComposioActionCard({
  bubble,
  onSend,
  onDecline,
}: {
  bubble: NotchApprovalBubble;
  /** `edited` holds only the fields changed in edit mode. */
  onSend: (edited?: Record<string, string>) => void;
  onDecline: () => void;
}) {
  const [editing, setEditing] = useState(false);
  // Edit starts from the full value behind a preview (the whole mail body),
  // so a shortened preview is never sent back as the message.
  const initialValue = (field: NotchApprovalBubble["fields"][number]) => field.fullValue ?? field.value;
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(bubble.fields.map((field) => [field.key, initialValue(field)])),
  );
  const brand = knownBrand(bubble.brand);
  const fields = bubble.fields;

  const send = () => {
    if (!editing) {
      onSend();
      return;
    }
    const changed: Record<string, string> = {};
    for (const field of fields) {
      const next = draft[field.key] ?? "";
      if (next !== initialValue(field)) changed[field.key] = next;
    }
    onSend(Object.keys(changed).length ? changed : undefined);
  };

  return (
    <div
      className="composio-bubble"
      role="dialog"
      aria-modal="true"
      aria-labelledby="composio-bubble-title"
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="composio-bubble-top">
        <span className="composio-bubble-app">
          <span className={cx("composio-bubble-mark", brand && "has-brand")} aria-hidden="true">
            {brand ? <BrandMark id={brand} size={28} /> : <Icon name="plug" size={20} />}
          </span>
          <span className="composio-bubble-appname">{bubble.app}</span>
        </span>
        <button
          type="button"
          className="composio-bubble-close"
          onClick={onDecline}
          aria-label="Close"
          title="Close"
        >
          <Icon name="close" size={14} />
        </button>
      </div>

      <div className="composio-bubble-main">
        <div className="composio-bubble-body">
          <h2 id="composio-bubble-title" className="composio-bubble-title">
            {bubble.title}
          </h2>
          {fields.length === 0 ? (
            <p className="composio-bubble-empty">{bubble.detail || "Run this action?"}</p>
          ) : editing ? (
            <div className="composio-bubble-form">
              {fields.map((field) => (
                <label className="composio-bubble-field is-edit" key={field.key}>
                  <span className="composio-bubble-label">{field.label}</span>
                  {field.multiline ? (
                    <textarea
                      value={draft[field.key] ?? ""}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, [field.key]: event.target.value }))
                      }
                      rows={Math.min(6, Math.max(2, Math.ceil((draft[field.key]?.length ?? 0) / 46)))}
                      spellCheck
                    />
                  ) : (
                    <input
                      value={draft[field.key] ?? ""}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, [field.key]: event.target.value }))
                      }
                      spellCheck={false}
                    />
                  )}
                </label>
              ))}
            </div>
          ) : (
            <dl className="composio-bubble-fields">
              {fields.slice(0, 8).map((field, index) => {
                const last = index === fields.length - 1;
                return (
                  <div className="composio-bubble-field" key={field.key}>
                    <dt className="composio-bubble-label">{field.label}:</dt>
                    <dd
                      className={cx(
                        "composio-bubble-value",
                        last && "is-preview",
                        field.multiline && "is-multiline",
                      )}
                    >
                      {field.value || "—"}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
        </div>

        <div className="composio-bubble-actions">
          <button type="button" className="composio-bubble-primary" onClick={send} autoFocus>
            {bubble.primary}
          </button>
          {fields.length > 0 ? (
            editing ? (
              <button
                type="button"
                className="composio-bubble-secondary"
                onClick={() => setEditing(false)}
              >
                Back
              </button>
            ) : (
              <button
                type="button"
                className="composio-bubble-secondary"
                onClick={() => setEditing(true)}
              >
                Edit
              </button>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}
