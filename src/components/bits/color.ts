/**
 * Canvas cannot read `var(--token)` or `color-mix()`. Paint a throwaway span,
 * read what the browser resolved, and hand that rgb() string to the canvas.
 * Plain hex and rgb() values pass straight through.
 */
export function resolveCssColor(value: string): string {
  if (typeof document === "undefined") return value;
  if (!value) return value;
  if (!value.includes("var(") && !value.includes("color-mix(")) return value;
  const probe = document.createElement("span");
  probe.style.cssText = `position:absolute;left:-9999px;top:0;pointer-events:none;color:${value}`;
  document.body.appendChild(probe);
  const resolved = getComputedStyle(probe).color || value;
  probe.remove();
  return resolved;
}
