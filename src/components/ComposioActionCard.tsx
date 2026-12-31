import { useState } from "react";
import type { BrandId } from "../lib/brands";
import type { NotchApprovalBubble } from "../lib/notchApproval";
import { cx } from "../lib/util";
import { BrandMark } from "./BrandMark";
import { Icon } from "./Icons";
import "../styles-approval.css";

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

export type ActionCardState = "pending" | "allowed" | "declined" | "error";

/**
 * The prepared-message card for a connected app (Gmail, Slack, …): the app
 * mark, what will happen, the message fields and Send / Edit / X. It sits in
 * the chat thread beside the assistant's work after the answer arrives, and
 * also works as the centred dialog in the notch. Edit turns the fields into
 * inputs so the message can be changed before it is sent.
 */
export function ComposioActionCard({
  bubble,
  onSend,
  onDecline,
  state = "pending",
  edited,
  inline = false,
}: {
  bubble: NotchApprovalBubble;
  /** `edited` holds only the fields changed in edit mode. */
  onSend: (edited?: Record<string, string>) => void;
  onDecline: () => void;
  /** After the answer the card stays in the thread, marked allowed or declined. */
  state?: ActionCardState;
  edited?: Record<string, string>;
  inline?: boolean;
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
  const pending = state === "pending";
  const canEdit = pending && fields.length > 0;
  const shownValue = (field: NotchApprovalBubble["fields"][number]) =>
    edited && edited[field.key] !== undefined ? edited[field.key] : field.value;

  const send = () => {
    if (!pending) return;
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
    setEditing(false);
  };

  const plainFields = fields.filter((field) => !field.multiline);
  const bodyFields = fields.filter((field) => field.multiline);

  return (
    <section
      className={cx("lc-perm lc-mail", inline && "is-inline", !pending && "is-settled")}
      role={inline ? "group" : "dialog"}
      aria-modal={inline ? undefined : "true"}
      aria-label={`${bubble.app}: ${bubble.title}`}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <header className="lc-perm-head">
        <span className={cx("lc-mail-brand", brand && "has-brand")} aria-hidden="true">
          {brand ? <BrandMark id={brand} size={26} /> : <Icon name="plug" size={19} />}
        </span>
        <div className="lc-perm-heading">
          <span className="lc-mail-app">{bubble.app}</span>
          <h2 className="lc-perm-title">{bubble.title}</h2>
        </div>
        {pending ? (
          <button
            type="button"
            className="lc-perm-close"
            onClick={onDecline}
            aria-label={bubble.secondary ? "Close without sending" : "Close"}
            title="Close"
          >
            <Icon name="close" size={14} />
          </button>
        ) : null}
      </header>

      <div className="lc-perm-body">
        {fields.length === 0 ? (
          <p className="lc-perm-note">{bubble.detail || "Run this action?"}</p>
        ) : editing && pending ? (
          <div className="lc-mail-edit">
            {fields.map((field) => (
              <label key={field.key}>
                <span>{field.label}</span>
                {field.multiline ? (
                  <textarea
                    value={draft[field.key] ?? ""}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, [field.key]: event.target.value }))
                    }
                    rows={Math.min(8, Math.max(3, Math.ceil((draft[field.key]?.length ?? 0) / 52)))}
                    spellCheck
                  />
                ) : (
                  <input
                    value={draft[field.key] ?? ""}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, [field.key]: event.target.value }))
                    }
                    spellCheck={field.key !== "recipient_email" && field.key !== "to"}
                  />
                )}
              </label>
            ))}
          </div>
        ) : (
          <dl className="lc-mail-fields">
            {plainFields.map((field) => {
              const value = shownValue(field);
              return (
                <div className="lc-mail-row" key={field.key}>
                  <dt>{field.label}</dt>
                  <dd className={cx(!value && "is-empty")}>{value || "—"}</dd>
                </div>
              );
            })}
            {bodyFields.map((field) => {
              const value = shownValue(field);
              const long = value.length > 240 || value.split("\n").length > 4;
              return (
                <div className="lc-mail-row is-body" key={field.key}>
                  <dt>{field.label}</dt>
                  <dd className={cx("lc-mail-body", long && "is-clamped")}>{value || "—"}</dd>
                </div>
              );
            })}
          </dl>
        )}
        {!editing && pending && bodyFields.length > 0 ? (
          <p className="lc-perm-note">Nothing is sent until you press {bubble.primary}.</p>
        ) : null}
      </div>

      {pending ? (
        <footer className="lc-perm-foot">
          <span className="lc-perm-hint">{editing ? "Edit the fields, then send." : bubble.detail}</span>
          <span className="lc-perm-spacer" />
          {editing ? (
            <button
              type="button"
              className="lc-perm-btn is-small"
              onClick={() => setEditing(false)}
            >
              Back
            </button>
          ) : canEdit ? (
            <button
              type="button"
              className="lc-perm-btn is-small"
              onClick={() => setEditing(true)}
            >
              <Icon name="wrench" size={12} />
              {bubble.secondary || "Edit"}
            </button>
          ) : null}
          <button type="button" className="lc-perm-btn is-primary is-small" onClick={send} autoFocus>
            {bubble.primary}
            <Icon name="chevronRight" size={12} />
          </button>
        </footer>
      ) : (
        <footer className="lc-perm-foot">
          {state === "allowed" ? (
            <span className="lc-mail-status is-sent">
              <Icon name="check" size={12} />
              {bubble.primary === "Send" ? "Sent" : `${bubble.primary} approved`}
            </span>
          ) : state === "error" ? (
            <span className="lc-perm-state is-error">
              <Icon name="close" size={12} />
              Could not finish
            </span>
          ) : (
            <span className="lc-mail-status is-declined">
              <Icon name="close" size={12} />
              Not sent
            </span>
          )}
          <span className="lc-perm-spacer" />
          <span className="lc-perm-hint">{bubble.detail}</span>
        </footer>
      )}
    </section>
  );
}
