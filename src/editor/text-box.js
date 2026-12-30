// The box that edits one text, with its links and bold words.
//
// The runs from rich-text.js are the text, and the box only shows them. The browser
// does the typing. After it, the box compares the characters with the runs, and draws
// them again when the browser formatted something in its own way. So typing, pasting
// and every phone keyboard all go through the same step.

import {
  addMark,
  findCaretAfter,
  findMarked,
  findTyped,
  findTypingMarks,
  listMarks,
  removeMarks,
  replaceRuns,
  sliceRuns,
  toText,
} from "../email/rich-text.js";

const ICONS = {
  bold: `<path d="M6 4h5a3 3 0 0 1 0 6H6zM6 10h6a3 3 0 0 1 0 6H6z"/>`,
  link: `<path d="M8.5 11.5a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1M11.5 8.5a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1"/>`,
};
const KEYS = { b: "bold", k: "link" };
const LINE_START = { direction: "backward", unit: "lineboundary" };
const LINE_END = { direction: "forward", unit: "lineboundary" };
const LINE_KEYS = {
  ArrowUp: { direction: "backward", unit: "line" },
  ArrowDown: { direction: "forward", unit: "line" },
  Home: LINE_START,
  End: LINE_END,
  "Meta+ArrowLeft": LINE_START,
  "Meta+ArrowRight": LINE_END,
};

// Where the caret was, and in which text, for a box that is drawn anew by an undo.
let lastCaret = { id: null, at: 0, text: "" };

// Counts how often the caret was moved. Typing in another place is another step for an
// undo, also in a box that was drawn anew for the same text.
let burst = 0;

const readBox = (node) =>
  [...node.childNodes]
    .map((child) => {
      if (child.nodeType === Node.TEXT_NODE) return child.data;
      return child.nodeName === "BR" ? "\n" : readBox(child);
    })
    .join("");

// A box that is empty or ends with a line break needs one more to show the last line.
const needsFiller = (text) => !text || text.endsWith("\n");

const fillBox = (box, runs, kindOf) => {
  const nodes = runs.map(([characters, ...marks]) => {
    if (!marks.length) return document.createTextNode(characters);
    const span = document.createElement("span");
    span.className = [...new Set(marks.map((mark) => `is-${kindOf(mark)}`))].join(" ");
    span.textContent = characters;
    return span;
  });
  if (needsFiller(toText(runs))) nodes.push(document.createElement("br"));
  box.replaceChildren(...nodes);
};

const readPlace = (box, node, offset) => {
  const range = document.createRange();
  range.selectNodeContents(box);
  range.setEnd(node, offset);
  return readBox(range.cloneContents()).length;
};

const readSelection = (box) => {
  const selection = document.getSelection();
  if (!selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!box.contains(range.startContainer) || !box.contains(range.endContainer)) return null;
  return {
    start: readPlace(box, range.startContainer, range.startOffset),
    end: readPlace(box, range.endContainer, range.endOffset),
  };
};

const findPlace = (box, place) => {
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  let left = place;
  let last = [box, 0];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (left <= node.length) return [node, left];
    left -= node.length;
    last = [node, node.length];
  }
  return last;
};

const select = (box, { start, end }) =>
  document.getSelection().setBaseAndExtent(...findPlace(box, start), ...findPlace(box, end));

// A double-click on Windows selects the space behind the word too.
const trimSelection = (text, { start, end }) => {
  const words = text.slice(start, end);
  return { start: start + words.search(/\S|$/), end: start + words.trimEnd().length };
};

// onInput gets the new runs, with a number that stays the same while someone types in
// one place, or with the name of a button. onLink gets the mark of a link that is new, or
// that someone wants to edit. onSelect gets the text with the selection in it, as { text,
// start, end }, or null once the focus is elsewhere. findLinePlace returns where a key goes
// by the lines of the email, see click-place.js.
export const createTextBox = ({
  field,
  id,
  labelId,
  onInput,
  onLink,
  onSelect,
  findLinePlace,
}) => {
  const { kindOf, known } = field;
  const isLink = (mark) => kindOf(mark) === "link";
  let runs = field.value;
  let selection = null;
  let replaced = null;
  // Whether someone clicked in the email to type here, and so looks at the lines there.
  let isFromEmail = false;
  // Typing goes on with these marks, for as long as the caret stays there.
  let typing = null;

  const root = document.createElement("div");
  root.className = "text-box";
  const box = document.createElement("div");
  box.className = "text-box-input";
  box.id = id;
  box.contentEditable = "true";
  try {
    box.contentEditable = "plaintext-only";
  } catch {
    // An older browser. What it formats is drawn over.
  }
  box.setAttribute("role", "textbox");
  box.setAttribute("aria-multiline", "true");
  box.setAttribute("aria-labelledby", labelId);
  root.append(box);
  fillBox(box, runs, kindOf);

  const draw = (place) => {
    const wanted = document.createElement("div");
    fillBox(wanted, runs, kindOf);
    if (wanted.innerHTML === box.innerHTML) return;
    fillBox(box, runs, kindOf);
    if (place) select(box, place);
  };

  const buttons = Object.entries({ bold: field.canBold, link: field.canLink })
    .filter(([, isPossible]) => isPossible)
    .map(([kind]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.innerHTML = `<svg class="icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[kind]}</svg><span>${kind === "bold" ? "Bold" : "Link"}</span>`;
      // The words have to stay selected.
      button.addEventListener("pointerdown", (event) => event.preventDefault());
      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", () => toggle(kind));
      return { kind, button };
    });
  const hint = document.createElement("p");
  hint.className = "text-box-hint";
  hint.setAttribute("role", "status");
  if (buttons.length) {
    const bar = document.createElement("div");
    bar.className = "text-box-bar";
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Selected words");
    bar.append(...buttons.map(({ button }) => button), hint);
    root.append(bar);
  }

  // What a button would change: the selected words, or all of the link or bold words
  // that the caret is in.
  const findRange = (kind) => {
    if (!selection) return null;
    const { start, end } = selection;
    const isKind = (mark) => kindOf(mark) === kind;
    // At the end of a link the caret is not in it, because typing goes on without it.
    const isIn = () => (typing?.marks ?? findTypingMarks(runs, start, end, isLink)).some(isKind);
    const range =
      end > start
        ? trimSelection(toText(runs), selection)
        : isIn() && findMarked(runs, start, isKind);
    // Without the spaces around it, a selected space ends before it starts.
    if (!range || range.start >= range.end) return null;
    const isOn = sliceRuns(runs, range.start, range.end).every(([, ...marks]) => marks.some(isKind));
    return { ...range, isKind, isOn };
  };

  const syncButtons = () =>
    buttons.forEach(({ kind, button }) => {
      const range = findRange(kind);
      const isOn = Boolean(range?.isOn);
      // Bold goes on and off. A link has an address that would be lost, so its button
      // leads there, and another one takes the link off.
      if (kind === "link") button.lastChild.textContent = isOn ? "Edit link" : "Link";
      else button.setAttribute("aria-pressed", String(isOn));
      if (range) hint.textContent = "";
    });

  // The browser reports a new selection a moment later, which can be after the next key.
  const syncSelection = () => {
    const next = root.contains(document.activeElement) && readSelection(box);
    if (!next) return;
    const isSame = selection?.start === next.start && selection.end === next.end;
    selection = next;
    followCaret(next);
    if (!isSame) onSelect({ text: toText(runs), ...next });
  };

  const toggle = (kind) => {
    syncSelection();
    const range = findRange(kind);
    if (!range) {
      hint.textContent = "Select some words first";
      return;
    }
    const { start, end, isKind, isOn } = range;
    if (kind === "link") {
      const links = listMarks(sliceRuns(runs, start, end)).filter(isKind);
      // One link for all of the words would lose the addresses of the others.
      if (links.length > 1) {
        hint.textContent = "Select only one link";
        return;
      }
      if (isOn) {
        onLink(links[0]);
        return;
      }
    }
    let added = null;
    if (isOn) {
      runs = removeMarks(runs, start, end, isKind);
    } else {
      // A link that is partly selected grows. Otherwise one of the template that is not in
      // the text comes back, with its address, before there is a new one.
      const used = listMarks(runs);
      let count = 1;
      while (used.includes(`link${count}`)) count += 1;
      const isFree = (mark) => isKind(mark) && (kind === "bold" || !used.includes(mark));
      added =
        listMarks(sliceRuns(runs, start, end)).find(isKind) ??
        known.find(isFree) ??
        (kind === "bold" ? "bold" : `link${count}`);
      runs = addMark(runs, start, end, added, isKind, { isOuter: kind === "link" });
    }
    typing = null;
    // Selecting the words again takes the focus from the button.
    const focused = document.activeElement;
    const place = selection;
    draw(place);
    if (focused !== box && root.contains(focused)) focused.focus();
    selection = place;
    // An undo draws a new box, with the caret where it was.
    lastCaret = { id, at: place.end, text: toText(runs) };
    onInput(runs, { name: kind });
    syncButtons();
    if (kind === "link" && added !== null) onLink(added);
  };

  const change = ({ start, end, characters }) => {
    const marks =
      start === end && typing?.at === start
        ? typing.marks
        : findTypingMarks(runs, start, end, isLink);
    runs = replaceRuns(runs, start, end, characters, marks);
    const at = start + characters.length;
    // Words that were all deleted take their link or bold along.
    const used = listMarks(runs);
    typing = { at, marks: marks.filter((mark) => used.includes(mark)) };
    lastCaret = { id, at, text: toText(runs) };
    selection = { start: at, end: at };
    onSelect({ text: toText(runs), ...selection });
    return selection;
  };

  const followCaret = ({ start, end }) => {
    if (typing?.at === start && start === end) return;
    typing = null;
    burst += 1;
  };

  box.addEventListener("beforeinput", (event) => {
    replaced = readSelection(box);
    // The selection can have changed just now, before there is an event for it.
    if (replaced && !event.isComposing) followCaret(replaced);
    if (/^(?:format|history)/.test(event.inputType)) event.preventDefault();
    if (!/^insert(?:Paragraph|LineBreak)$/.test(event.inputType) || !event.cancelable) return;
    event.preventDefault();
    if (!replaced) return;
    draw(change({ ...replaced, characters: "\n" }));
    onInput(runs, { burst });
  });

  box.addEventListener("input", (event) => {
    const before = toText(runs);
    let after = readBox(box);
    // The line break at the end can be the one that only shows the last line.
    if (box.lastChild?.nodeName === "BR") after = after.slice(0, -1);
    const caret = Math.min(readSelection(box)?.end ?? after.length, after.length);
    const typed = findTyped(before, after, caret, replaced);
    replaced = null;
    if (typed.start === typed.end && !typed.characters) return;
    const place = change(typed);
    // Drawing would take the word away from a keyboard that is still composing it.
    if (!event.isComposing) draw(place);
    onInput(runs, { burst });
  });
  box.addEventListener("compositionend", () => draw(readSelection(box)));

  box.addEventListener("pointerdown", () => {
    isFromEmail = false;
  });

  const moveByLine = (event) => {
    const { key, shiftKey, ctrlKey, metaKey, altKey, isComposing } = event;
    const move = LINE_KEYS[metaKey ? `Meta+${key}` : key];
    if (!move || !isFromEmail || !selection || ctrlKey || altKey || isComposing) return false;
    event.preventDefault();
    const { anchorNode, anchorOffset, focusNode, focusOffset } = document.getSelection();
    const place = findLinePlace(toText(runs), readPlace(box, focusNode, focusOffset), move);
    const anchor = shiftKey ? readPlace(box, anchorNode, anchorOffset) : place;
    document.getSelection().setBaseAndExtent(...findPlace(box, anchor), ...findPlace(box, place));
    syncSelection();
    syncButtons();
    return true;
  };

  box.addEventListener("keydown", (event) => {
    // One key can move the caret away and the next one back, before there is an event.
    if (!event.isComposing) syncSelection();
    if (moveByLine(event)) return;
    const kind = KEYS[event.key.toLowerCase()];
    if (!kind || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (buttons.some((button) => button.kind === kind)) toggle(kind);
  });

  const onSelectionChange = () => {
    if (!box.isConnected) {
      document.removeEventListener("selectionchange", onSelectionChange);
      return;
    }
    syncSelection();
    syncButtons();
  };
  document.addEventListener("selectionchange", onSelectionChange);
  // The buttons need the selection, but nothing shows it once the focus is elsewhere.
  root.addEventListener("focusout", (event) => {
    if (root.contains(event.relatedTarget)) return;
    selection = null;
    onSelect(null);
    hint.textContent = "";
    syncButtons();
  });
  let isNew = true;
  box.addEventListener("focus", () => {
    if (isNew && lastCaret.id === id) {
      // An undo leaves the caret where it took words away, or behind those it brought back.
      const text = toText(runs);
      const at = findCaretAfter(lastCaret.text, lastCaret.at, text);
      lastCaret = { id, at, text };
      select(box, { start: at, end: at });
    }
    isNew = false;
    // Words can still be selected from before, which is no new selection to report.
    syncSelection();
    syncButtons();
  });
  syncButtons();

  return {
    root,
    input: box,
    // Takes the whole link off, and leaves its words.
    removeLink: (mark) => {
      runs = removeMarks(runs, 0, toText(runs).length, (other) => other === mark);
      typing = null;
      draw();
      onInput(runs, { name: "remove link" });
      syncButtons();
    },
    // Puts the caret in a place of the text, or selects the words from start to end.
    // Someone clicked there in the email.
    select: (place) => {
      isFromEmail = true;
      box.focus({ preventScroll: true });
      select(box, place);
      syncSelection();
      syncButtons();
      // A long text scrolls inside the box, and the place can be further down.
      const [rect] = document.getSelection().getRangeAt(0).getClientRects();
      const { top, bottom } = box.getBoundingClientRect();
      if (rect && rect.bottom > bottom) box.scrollTop += rect.bottom - bottom + 8;
      if (rect && rect.top < top) box.scrollTop -= top - rect.top + 8;
    },
  };
};
