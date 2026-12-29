// Where in a text someone clicked in the email, for the box that edits that text.

import { findShownPlace, findWord } from "../email/rich-text.js";

// The characters of an element as the page has them, with "\n" only for a line break.
const read = (node) =>
  [...node.childNodes]
    .map((child) => {
      if (child.nodeType === Node.TEXT_NODE) return child.data.replace(/\n/g, " ");
      return child.nodeName === "BR" ? "\n" : read(child);
    })
    .join("");

const readBefore = (root, [node, offset]) => {
  const range = root.ownerDocument.createRange();
  range.selectNodeContents(root);
  range.setEnd(node, offset);
  return read(range.cloneContents()).length;
};

const findPoint = (doc, x, y) => {
  const position = doc.caretPositionFromPoint?.(x, y);
  if (position) return [position.offsetNode, position.offset];
  // For browsers from before 2025.
  const range = doc.caretRangeFromPoint?.(x, y);
  return range ? [range.startContainer, range.startOffset] : null;
};

// What to keep from the moment the mouse goes down, for findClickedPlace.
export const readPress = (doc, { clientX, clientY }) => {
  const { anchorNode, anchorOffset, focusNode, focusOffset } = doc.getSelection() ?? {};
  return { x: clientX, y: clientY, selected: [anchorNode, anchorOffset, focusNode, focusOffset] };
};

// How far the mouse has to move for a drag.
const DRAG = 4;

// root is the element of the text in the email, and text its characters. press is
// what readPress returned for this click. Returns where the click was, or the words that
// a double-click or a drag selected. It is null for a click beside the text.
export const findClickedPlace = (root, click, text, press) => {
  const doc = root.ownerDocument;
  const selection = doc.getSelection();
  const isIn = (node) => node !== null && root.contains(node);
  const shown = read(root);
  const toPlace = (point) => findShownPlace(text, shown, readBefore(root, point));

  // The words that were selected before stay selected after a click on a link.
  const isNew = readPress(doc, click).selected.some((value, index) => value !== press.selected[index]);
  if (isNew && !selection.isCollapsed) {
    // Three clicks select up to the start of the next text.
    const all = doc.createRange();
    all.selectNodeContents(root);
    const range = selection.getRangeAt(0);
    const start = range.compareBoundaryPoints(Range.START_TO_START, all) < 0 ? all : range;
    const end = range.compareBoundaryPoints(Range.END_TO_END, all) > 0 ? all : range;
    if (isIn(start.startContainer) && isIn(end.endContainer)) {
      return {
        start: toPlace([start.startContainer, start.startOffset]),
        end: toPlace([end.endContainer, end.endOffset]),
      };
    }
  }

  const point = findPoint(doc, click.clientX, click.clientY);
  if (!point || !isIn(point[0])) return null;
  const place = toPlace(point);
  // A browser selects nothing in a link or a button, so the same words are found here.
  if (click.detail > 2) return { start: 0, end: text.length };
  if (click.detail === 2) return findWord(text, place);
  const from = findPoint(doc, press.x, press.y);
  const isDrag = Math.abs(click.clientX - press.x) + Math.abs(click.clientY - press.y) > DRAG;
  if (!isDrag || !from || !isIn(from[0])) return { start: place, end: place };
  const other = toPlace(from);
  return { start: Math.min(place, other), end: Math.max(place, other) };
};
