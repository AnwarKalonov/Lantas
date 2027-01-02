import React, { useMemo } from "react";
import { Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { colors, monoFont, radius } from "../theme";

/**
 * A light Markdown renderer for chat replies: fenced code blocks, headings,
 * lists, quotes, bold, italics, inline code and links. Keeps the desktop look
 * without pulling in a large Markdown package.
 */

interface Props {
  text: string;
}

type Block = { type: "code"; lang: string; code: string } | { type: "prose"; text: string };

function splitBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const fence = /```([^\n`]*)\n?([\s\S]*?)(?:```|$)/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(text))) {
    if (match.index > cursor) {
      blocks.push({ type: "prose", text: text.slice(cursor, match.index) });
    }
    blocks.push({ type: "code", lang: match[1].trim(), code: match[2].replace(/\n$/, "") });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) blocks.push({ type: "prose", text: text.slice(cursor) });
  return blocks;
}

const INLINE = /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|\*[^*\n]+\*|_[^_\n]+_)/g;

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let index = 0;
  let match: RegExpExecArray | null;
  INLINE.lastIndex = 0;
  while ((match = INLINE.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    const key = `${keyPrefix}-${index++}`;
    if (token.startsWith("**") || token.startsWith("__")) {
      nodes.push(
        <Text key={key} style={styles.bold}>
          {token.slice(2, -2)}
        </Text>,
      );
    } else if (token.startsWith("`")) {
      nodes.push(
        <Text key={key} style={styles.inlineCode}>
          {token.slice(1, -1)}
        </Text>,
      );
    } else if (token.startsWith("[")) {
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      if (link) {
        const url = link[2];
        nodes.push(
          <Text
            key={key}
            style={styles.link}
            onPress={() => {
              const target = /^https?:\/\//i.test(url) ? url : `https://${url}`;
              void Linking.openURL(target).catch(() => undefined);
            }}
          >
            {link[1]}
          </Text>,
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(
        <Text key={key} style={styles.italic}>
          {token.slice(1, -1)}
        </Text>,
      );
    }
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function Prose({ text }: { text: string }) {
  const lines = text.split("\n");
  const elements: React.ReactNode[] = [];
  let paragraph: string[] = [];
  let key = 0;

  const flush = () => {
    if (!paragraph.length) return;
    const content = paragraph.join("\n");
    elements.push(
      <Text key={`p-${key++}`} style={styles.paragraph}>
        {renderInline(content, `p-${key}`)}
      </Text>,
    );
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1].length;
      elements.push(
        <Text
          key={`h-${key++}`}
          style={[styles.heading, level === 1 ? styles.h1 : level === 2 ? styles.h2 : styles.h3]}
        >
          {renderInline(heading[2], `h-${key}`)}
        </Text>,
      );
      continue;
    }
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      flush();
      elements.push(<View key={`hr-${key++}`} style={styles.rule} />);
      continue;
    }
    const bullet = /^(\s*)[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      flush();
      const indent = Math.min(3, Math.floor(bullet[1].length / 2));
      elements.push(
        <View key={`li-${key++}`} style={[styles.listRow, indent > 0 ? { paddingLeft: indent * 14 } : null]}>
          <Text style={styles.bullet}>•</Text>
          <Text style={styles.listText}>{renderInline(bullet[2], `li-${key}`)}</Text>
        </View>,
      );
      continue;
    }
    const numbered = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line);
    if (numbered) {
      flush();
      const indent = Math.min(3, Math.floor(numbered[1].length / 2));
      elements.push(
        <View key={`ol-${key++}`} style={[styles.listRow, indent > 0 ? { paddingLeft: indent * 14 } : null]}>
          <Text style={styles.number}>{numbered[2]}.</Text>
          <Text style={styles.listText}>{renderInline(numbered[3], `ol-${key}`)}</Text>
        </View>,
      );
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flush();
      elements.push(
        <View key={`q-${key++}`} style={styles.quote}>
          <Text style={[styles.paragraph, { color: colors.text2 }]}>{renderInline(quote[1], `q-${key}`)}</Text>
        </View>,
      );
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return <>{elements}</>;
}

export function Markdown({ text }: Props) {
  const blocks = useMemo(() => splitBlocks(text ?? ""), [text]);
  return (
    <View style={styles.root}>
      {blocks.map((block, index) =>
        block.type === "code" ? (
          <View key={`code-${index}`} style={styles.codeBlock}>
            {block.lang ? <Text style={styles.codeLang}>{block.lang}</Text> : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <Text style={styles.codeText} selectable>
                {block.code}
              </Text>
            </ScrollView>
          </View>
        ) : (
          <Prose key={`prose-${index}`} text={block.text} />
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { width: "100%" },
  paragraph: { color: colors.text, fontSize: 15, lineHeight: 22.5, marginBottom: 8 },
  heading: { color: colors.text, fontWeight: "700", marginTop: 4, marginBottom: 6 },
  h1: { fontSize: 20, lineHeight: 26 },
  h2: { fontSize: 17.5, lineHeight: 23 },
  h3: { fontSize: 15.5, lineHeight: 21 },
  bold: { fontWeight: "700", color: colors.text },
  italic: { fontStyle: "italic" },
  inlineCode: {
    fontFamily: monoFont,
    fontSize: 13,
    color: "#d7d9dd",
    backgroundColor: colors.codeBg,
  },
  link: { color: colors.brand, textDecorationLine: "underline" },
  listRow: { flexDirection: "row", marginBottom: 4, paddingRight: 4 },
  bullet: { width: 16, color: colors.text3, fontSize: 15, lineHeight: 22.5 },
  number: { minWidth: 22, color: colors.text3, fontSize: 15, lineHeight: 22.5 },
  listText: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 22.5 },
  quote: {
    borderLeftWidth: 2,
    borderLeftColor: colors.lineStrong,
    paddingLeft: 10,
    marginBottom: 8,
  },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.lineStrong, marginVertical: 10 },
  codeBlock: {
    backgroundColor: colors.codeBg,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: 10,
    marginBottom: 10,
  },
  codeLang: {
    color: colors.text4,
    fontSize: 10.5,
    marginBottom: 4,
    textTransform: "lowercase",
  },
  codeText: {
    fontFamily: monoFont,
    fontSize: 12.5,
    lineHeight: 18,
    color: "#d7d9dd",
  },
});
