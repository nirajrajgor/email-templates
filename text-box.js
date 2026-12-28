// The box that edits one text, with its links and bold words.
//
// The runs from rich-text.js are the text, and the box only shows them. The browser
// does the typing. After it, the box compares the characters with the runs, and draws
// them again when the browser formatted something in its own way. So typing, pasting
// and every phone keyboard all go through the same step.

import {
  addMark,
  findMarked,
  findTyped,
  findTypingMarks,
  listMarks,
  removeMarks,
  replaceRuns,
  sliceRuns,
  toText,
} from "./rich-text.js";

const ICONS = {
  bold: `<path d="M6 4h5a3 3 0 0 1 0 6H6zM6 10h6a3 3 0 0 1 0 6H6z"/>`,
  link: `<path d="M8.5 11.5a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1M11.5 8.5a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1"/>`,
};
const KEYS = { b: "bold", k: "link" };

// Where the caret was, for a box that is drawn anew by an undo.
let lastCaret = { id: null, at: 0 };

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

// onInput gets the new runs, and what was done to them other than typing. onLink gets
// the mark of a new link.
export const createTextBox = ({ field, id, labelId, onInput, onLink }) => {
  const { kindOf, known } = field;
  let runs = field.value;
  let selection = null;
  let replaced = null;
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
    const isKind = (mark) => kindOf(mark) === kind;
    const range =
      selection.end > selection.start
        ? trimSelection(toText(runs), selection)
        : findMarked(runs, selection.start, isKind);
    if (!range || range.start === range.end) return null;
    const isOn = sliceRuns(runs, range.start, range.end).every(([, ...marks]) => marks.some(isKind));
    return { ...range, isKind, isOn };
  };

  const syncButtons = () =>
    buttons.forEach(({ kind, button }) => {
      const range = findRange(kind);
      button.setAttribute("aria-pressed", String(Boolean(range?.isOn)));
      button.setAttribute("aria-disabled", String(!range));
      if (range) hint.textContent = "";
    });

  const toggle = (kind) => {
    const range = findRange(kind);
    if (!range) {
      hint.textContent = "Select some words first.";
      return;
    }
    const { start, end, isKind, isOn } = range;
    let added = null;
    if (isOn) {
      runs = removeMarks(runs, start, end, isKind);
    } else {
      // A link that is partly selected grows. Otherwise one that was taken out of the
      // text comes back, with its address, before there is a new one.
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
    const isInBox = document.activeElement === box;
    draw(isInBox ? selection : null);
    onInput(runs, { name: kind });
    syncButtons();
    if (kind === "link" && added !== null) onLink(added);
  };

  const change = ({ start, end, characters }) => {
    const marks =
      start === end && typing?.at === start
        ? typing.marks
        : findTypingMarks(runs, start, end, (mark) => kindOf(mark) === "link");
    runs = replaceRuns(runs, start, end, characters, marks);
    const at = start + characters.length;
    // A text that was cleared starts over.
    typing = { at, marks: runs.length ? marks : [] };
    lastCaret = { id, at };
    return { start: at, end: at };
  };

  box.addEventListener("beforeinput", (event) => {
    replaced = readSelection(box);
    if (/^(?:format|history)/.test(event.inputType)) event.preventDefault();
    if (!/^insert(?:Paragraph|LineBreak)$/.test(event.inputType) || !event.cancelable) return;
    event.preventDefault();
    if (!replaced) return;
    draw(change({ ...replaced, characters: "\n" }));
    onInput(runs);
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
    onInput(runs);
  });
  box.addEventListener("compositionend", () => draw(readSelection(box)));

  box.addEventListener("keydown", (event) => {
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
    const next = readSelection(box);
    if (!next || document.activeElement !== box) return;
    selection = next;
    if (next.start !== typing?.at || next.end !== typing.at) typing = null;
    syncButtons();
  };
  document.addEventListener("selectionchange", onSelectionChange);
  // The buttons need the selection, but nothing shows it once the focus is elsewhere.
  root.addEventListener("focusout", (event) => {
    if (root.contains(event.relatedTarget)) return;
    selection = null;
    hint.textContent = "";
    syncButtons();
  });
  let isNew = true;
  box.addEventListener("focus", () => {
    if (isNew && lastCaret.id === id) select(box, { start: lastCaret.at, end: lastCaret.at });
    isNew = false;
  });
  syncButtons();

  return { root, input: box };
};
