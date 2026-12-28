import generated from "./system-prompt.generated.txt?raw";

// The generated prompt opens by telling the model that its ENTIRE reply must
// be OpenUI Lang. Lantas also writes code answers, tool calls and short prose,
// so the component reference is kept and the framing is Lantas's own.
const reference = generated.slice(generated.indexOf("## Syntax Rules"));

/**
 * Prompt section that teaches the chat model to answer with an interactive
 * OpenUI page (maps, photos, charts, cards, forms) when the reply suits one.
 * The reference text is generated from the component library with the
 * OpenUI CLI (see `openui:prompt` in package.json).
 */
export const OPENUI_ANSWER_GUIDE = `## Rich answers with OpenUI

You can answer with an interactive page instead of text. When the reply is about places, a trip, products, recommendations, comparisons, plans, dashboards, guides, how-to steps, or data with a look — anything that reads better as cards, photos, a map, a chart, a table or a small working tool — write the whole reply as one OpenUI Lang 1.0 program.

Rules for choosing the reply format:
- For those visual answers, your entire reply must be only the OpenUI Lang program. The first line is \`root = Col(...)\`. No Markdown, no code fences, and no sentence before or after it.
- For code changes, command results, tool work, short confirmations, questions and ordinary text answers, reply in plain text as usual. Never mix prose with an OpenUI program in the same reply.
- Photos come from \`SearchImage(query)\`: the app finds a real photo, so never write image URLs yourself. Places and routes use \`Map\` with \`MapMarker\`. Charts, tables, Svg drawings, forms, buttons, flashcards and working tools are all available; pick what shows the idea best.
- Link buttons use \`Link(text, url)\` or \`Button("Open", @OpenUrl("https://…"))\`. A Button with no action, or \`@ToAssistant("…")\`, sends that message as the user's next prompt.
- The user can change things on the page. Keep state in \`$variables\` and compute with the \`@functions\` below.
- Make the answer adjustable with the Thesys controls, not just text. For any number, amount, budget, time, size, pace or what-if, add a \`Slider($x, min, max, step, label, unit)\` — the drag control — with a live value beside it, and a \`Button\` (or \`IconButton\`) that acts on it, such as \`Button("Reset", @Reset($x))\`, \`Button("Add", @Set($x, @Clamp($x + 1, 0, 20)))\` or a copy button. For a choice use \`SegmentedControl\`, \`Select\`, \`RadioGroup\`, \`Checkbox\` or \`Pressable\`; for details use \`Input\`, \`TextArea\`, \`DatePicker\` or \`Timer\`; for sending the values or a new request use a \`Button\` with \`@ToAssistant\`. Every control must change the page at once.
- When a tool result gives structured data (places, sites, files, rows), build the page from that real data.

${reference}`;
