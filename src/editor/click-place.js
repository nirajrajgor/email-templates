// Where in a text someone clicked in the email, for the box that edits that text. And the
// other way around: where the email shows a place in that text.

import { countShown, findShownPlace, findWord } from "../email/rich-text.js";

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
export const isDrag = (press, { clientX, clientY }) =>
  Math.abs(clientX - press.x) + Math.abs(clientY - press.y) > DRAG;

// root is the element of the text in the email, and text its characters. press is
// what readPress returned for this click, with typing as { start, end } when someone was
// typing in this text. Returns where the click was, or the words that a double-click, a
// drag or a click with Shift selected. It is null for a click beside the text.
export const findClickedPlace = (root, click, text, press) => {
  const doc = root.ownerDocument;
  const selection = doc.getSelection();
  const isIn = (node) => node !== null && root.contains(node);
  const shown = read(root);
  const toPlace = (point) => findShownPlace(text, shown, readBefore(root, point));

  const point = findPoint(doc, click.clientX, click.clientY);
  // The browser would select from where the last click was, and not from the caret.
  if (click.shiftKey && press.typing) {
    if (!point || !isIn(point[0])) return press.typing;
    const [{ start, end }, place] = [press.typing, toPlace(point)];
    return place < start ? { start: place, end } : { start, end: place };
  }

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

  const from = findPoint(doc, press.x, press.y);
  const isDragged = isDrag(press, click) && from !== null && isIn(from[0]);
  if (!point || !isIn(point[0])) {
    if (!isDragged) return null;
    // A drag that goes on past the text selects up to its start or its end.
    const { top, bottom } = root.getBoundingClientRect();
    const isBefore = click.clientY < top || (click.clientY <= bottom && click.clientX < press.x);
    const other = toPlace(from);
    return isBefore ? { start: 0, end: other } : { start: other, end: text.length };
  }
  const place = toPlace(point);
  // A browser selects nothing in a link or a button, so the same words are found here.
  if (click.detail > 2) return { start: 0, end: text.length };
  if (click.detail === 2) return findWord(text, place);
  if (!isDragged) return { start: place, end: place };
  const other = toPlace(from);
  return { start: Math.min(place, other), end: Math.max(place, other) };
};

// Each place in the text nodes of an element and behind its line breaks, with how many of
// the characters from read are before it.
const listPoints = (root) => {
  const points = [];
  let count = 0;
  const walk = (node) =>
    node.childNodes.forEach((child, index) => {
      if (child.nodeType === Node.TEXT_NODE) {
        for (let offset = 0; offset <= child.length; offset += 1) {
          points.push({ node: child, offset, count: count + offset });
        }
        count += child.length;
      } else if (child.nodeName === "BR") {
        count += 1;
        points.push({ node, offset: index + 1, count });
      } else {
        walk(child);
      }
    });
  walk(root);
  return points;
};

// Returns the range in the email that shows a selection in the text of the box, or null for
// a text without characters. root and text are the same as in findClickedPlace.
export const findShownRange = (root, text, { start, end }) => {
  const points = listPoints(root);
  if (!points.length) return null;
  const shown = read(root);
  const counts = countShown(shown);
  const toPlace = ({ count }) => findShownPlace(text, shown, count);
  // The file can have a line break and many spaces in one place, and the page shows nothing
  // for most of them. Only beside a character that shows is the place where people see it.
  const isBesideShown = ({ node, offset, count }) =>
    node.nodeType === Node.TEXT_NODE &&
    ((offset > 0 && counts[count] > counts[count - 1]) ||
      (offset < node.length && counts[count + 1] > counts[count]));

  const findPointAt = (place) => {
    let [low, high] = [0, points.length - 1];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (toPlace(points[middle]) < place) low = middle + 1;
      else high = middle;
    }
    const wanted = toPlace(points[low]);
    // A space at the end of the text is not shown, so the place is before it.
    if (wanted < place) return points.findLast(isBesideShown) ?? points[low];
    for (let index = low; index < points.length; index += 1) {
      if (toPlace(points[index]) !== wanted) break;
      if (isBesideShown(points[index])) return points[index];
    }
    return points[low];
  };

  const range = root.ownerDocument.createRange();
  const [from, to] = [findPointAt(start), findPointAt(end)];
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  return range;
};

// Where a key goes from a place in the text, by the lines that the email shows. The box can
// break its lines at other words. direction is "backward" or "forward", and unit is "line"
// or "lineboundary", as Selection.modify has them.
export const findLinePlace = (root, text, place, { direction, unit }) => {
  const range = findShownRange(root, text, { start: place, end: place });
  const edge = direction === "backward" ? 0 : text.length;
  if (!range) return edge;
  const doc = root.ownerDocument;
  const selection = doc.getSelection();
  selection.collapse(range.startContainer, range.startOffset);
  selection.modify("move", direction, unit);
  const { focusNode, focusOffset } = selection;
  selection.removeAllRanges();
  // There is no other line in this text.
  if (!root.contains(focusNode)) return edge;
  return findShownPlace(text, read(root), readBefore(root, [focusNode, focusOffset]));
};
