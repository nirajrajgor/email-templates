// The caret and the selected words in the email, while someone types in the box of that
// text in the panel. The focus stays in the box, so the browser shows neither here.

import { findShownRange } from "./click-place.js";

// Light with dark words, which can be read on every color a text or a button has.
export const TYPING_CSS = `
  ::highlight(typing) { background-color: #b2d4ff; color: #101828; }
  #edit-caret { animation: edit-caret 1.06s step-end infinite; pointer-events: none; position: absolute; width: 2px; z-index: 2147483647; }
  @keyframes edit-caret { 50% { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { #edit-caret { animation: none; } }
`;

// The page shows no spaces at the end of a line, so the caret would stand still when
// someone types one.
const measureEndSpaces = (text, place, style) => {
  if (!/^[ \t]*(?:\n|$)/.test(text.slice(place))) return 0;
  const [spaces] = text.slice(0, place).match(/[ \t]*$/);
  if (!spaces) return 0;
  const context = document.createElement("canvas").getContext("2d");
  context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return context.measureText(spaces).width;
};

// A place without a letter beside it, such as an empty line, has no size of its own.
const measureEmpty = (root, range) => {
  const probe = root.ownerDocument.createElement("span");
  probe.textContent = "\u200b";
  if (range) range.insertNode(probe);
  else root.prepend(probe);
  const rect = probe.getBoundingClientRect();
  const parent = probe.parentNode;
  probe.remove();
  parent.normalize();
  return rect;
};

// Behind the space that a line wraps at, the place is at the end of that line and at the start
// of the next one. The next letter goes to the next one, so the caret is there too. Returns
// the letter that starts the line, or null anywhere else.
const measureNextLine = ({ startContainer: node, startOffset }, rect) => {
  if (node.nodeType !== Node.TEXT_NODE || !/\s/.test(node.data[startOffset - 1])) return null;
  const skipped = node.data.slice(startOffset).search(/\S/);
  if (skipped < 0) return null;
  const letter = node.ownerDocument.createRange();
  const start = startOffset + skipped;
  letter.setStart(node, start);
  letter.setEnd(node, start + String.fromCodePoint(node.data.codePointAt(start)).length);
  const [next] = letter.getClientRects();
  return next && next.top > rect.top + rect.height / 2 ? next : null;
};

// Shows a selection from the box, { start, end } in text, in root, which is the element of
// that text in the email. Without root, it only takes the last one away.
export const markTyping = (doc, root, { text, start, end } = {}) => {
  const view = doc.defaultView;
  doc.getElementById("edit-caret")?.remove();
  view.CSS.highlights?.delete("typing");
  if (!root) return;
  const range = findShownRange(root, text, { start, end });
  if (start !== end) {
    if (range && view.Highlight) view.CSS.highlights?.set("typing", new view.Highlight(range));
    return;
  }

  const holder = range?.startContainer ?? root;
  const style = view.getComputedStyle(
    holder.nodeType === Node.TEXT_NODE ? holder.parentElement : holder,
  );
  const [found] = range?.getClientRects() ?? [];
  const rect = (found && measureNextLine(range, found)) ?? found ?? measureEmpty(root, range);
  const left = rect.left + measureEndSpaces(text, start, style);
  const caret = doc.createElement("div");
  caret.id = "edit-caret";
  Object.assign(caret.style, {
    // The color of the text, which can be read on what is behind it.
    background: style.color,
    height: `${rect.height}px`,
    left: `${left + view.scrollX - 1}px`,
    top: `${rect.top + view.scrollY}px`,
  });
  // Outside the body, whose own position would move it.
  doc.documentElement.append(caret);
};
