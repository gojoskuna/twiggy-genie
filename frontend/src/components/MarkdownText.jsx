import React from "react";

/**
 * Lightweight, XSS-safe Markdown renderer (never uses dangerouslySetInnerHTML).
 * Supports **bold**, *italic*, `code`, bullet/numbered lists, and headings.
 */
function renderInline(text, keyPrefix) {
  const parts = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match;
  let i = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={`${keyPrefix}-b-${i}`} className="font-semibold text-stone-900">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={`${keyPrefix}-c-${i}`}
          className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[0.82em] text-orange-700"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(
        <em key={`${keyPrefix}-i-${i}`} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    }
    lastIndex = regex.lastIndex;
    i += 1;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

export default function MarkdownText({ content }) {
  const lines = (content || "").split(/\r?\n/);
  const blocks = [];
  let listItems = [];
  let listType = null;

  const flushList = (key) => {
    if (!listItems.length) return;
    if (listType === "ol") {
      blocks.push(
        <ol key={`ol-${key}`} className="my-1.5 list-decimal space-y-1 pl-5">
          {listItems.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, `ol-${key}-${idx}`)}
            </li>
          ))}
        </ol>
      );
    } else {
      blocks.push(
        <ul key={`ul-${key}`} className="my-1.5 list-disc space-y-1 pl-5">
          {listItems.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, `ul-${key}-${idx}`)}
            </li>
          ))}
        </ul>
      );
    }
    listItems = [];
    listType = null;
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trimEnd();
    const bulletMatch = line.match(/^\s*[-*•]\s+(.*)$/);
    const numMatch = line.match(/^\s*\d+\.\s+(.*)$/);
    const headingMatch = line.match(/^#{1,3}\s+(.*)$/);

    if (bulletMatch) {
      if (listType && listType !== "ul") flushList(idx);
      listType = "ul";
      listItems.push(bulletMatch[1]);
      return;
    }
    if (numMatch) {
      if (listType && listType !== "ol") flushList(idx);
      listType = "ol";
      listItems.push(numMatch[1]);
      return;
    }

    flushList(idx);

    if (!line.trim()) {
      blocks.push(<div key={`sp-${idx}`} className="h-1.5" />);
      return;
    }

    if (headingMatch) {
      blocks.push(
        <p key={`h-${idx}`} className="mt-1.5 font-semibold text-stone-900">
          {renderInline(headingMatch[1], `h-${idx}`)}
        </p>
      );
      return;
    }

    blocks.push(
      <p key={`p-${idx}`} className="leading-relaxed">
        {renderInline(line, `p-${idx}`)}
      </p>
    );
  });

  flushList("end");

  return <div className="space-y-0.5 text-sm text-stone-800">{blocks}</div>;
}
