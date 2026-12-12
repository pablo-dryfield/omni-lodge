import { Fragment, type ReactNode } from "react";

const wordCharacter = /[\p{L}\p{N}_]/u;

// Render WhatsApp's inline markers as React nodes. Keep URLs and code literal,
// and never interpret message content as HTML.
function formatText(text: string, active: string[] = []): ReactNode[] {
  const tokens = /https?:\/\/[^\s<>]+|```([\s\S]+?)```|`([^`\r\n]+)`|([*_~])(\S(?:[^\r\n]*?\S)?)\3/g;
  const nodes: ReactNode[] = [];
  let end = 0;
  let match: RegExpExecArray | null;

  while ((match = tokens.exec(text))) {
    nodes.push(text.slice(end, match.index));
    const [token, blockCode, inlineCode, marker, content] = match;
    const before = text[match.index - 1] ?? "";
    const after = text[match.index + token.length] ?? "";
    let node: ReactNode = token;

    if (blockCode !== undefined || inlineCode !== undefined) {
      node = <code>{blockCode ?? inlineCode}</code>;
    } else if (
      marker &&
      !active.includes(marker) &&
      !wordCharacter.test(before) &&
      !wordCharacter.test(after) &&
      before !== marker &&
      after !== marker &&
      !content.startsWith(marker) &&
      !content.endsWith(marker)
    ) {
      const children = formatText(content, [...active, marker]);
      node = marker === "*" ? <strong>{children}</strong>
        : marker === "_" ? <em>{children}</em>
          : <s>{children}</s>;
    }

    nodes.push(<Fragment key={match.index}>{node}</Fragment>);
    end = match.index + token.length;
  }

  nodes.push(text.slice(end));
  return nodes;
}

export default function WhatsAppFormattedText({ children }: { children: string }) {
  return <>{formatText(children)}</>;
}
