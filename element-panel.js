// Lets people pick an element in the preview, with a click or with Tab and
// Enter, and edit it or the section around it in the side panel.

import { createColorInput, createFieldHead } from "./customizer.js";
import {
  describeInboxPreview,
  findMainElement,
  findWrittenLink,
  getMissingScheme,
  parseEmail,
} from "./email-edits.js";
import {
  copyEdits,
  countChanges,
  describeRef,
  duplicateSection,
  findLinkMismatches,
  findSection,
  findSections,
  isPresent,
  moveSection,
  parseKey,
  removeSection,
  toCopy,
} from "./email-sections.js";

// The keyboard focus ring: a blue line with a white one inside it, which keeps
// it visible on a blue button or a dark card.
const RING_LINE = 3;
const RING_GAP = 2;
const RING_WIDTH = RING_LINE + RING_GAP;

// Without the pointer cursor, Safari on iPhone ignores taps on plain text.
const HIGHLIGHT_CSS = `
  [data-edit-id] { cursor: pointer; }
  [data-edit-empty] { outline: 1px dashed #98a2b3; outline-offset: 2px; }
  [data-edit-empty]::after { content: "Empty text"; font: 500 13px/1.4 Arial, sans-serif; opacity: 0.7; }
  [data-edit-section] { outline: 1px dashed #2563eb; outline-offset: -1px; scroll-margin: 16px; }
  [data-edit-hover] { outline: 1px solid #2563eb; outline-offset: 2px; }
  [data-edit-selected] { outline: 2px solid #2563eb; outline-offset: 2px; scroll-margin: 16px; }
  [data-edit-id]:focus-visible { outline: ${RING_LINE}px solid #2563eb !important; outline-offset: ${RING_GAP}px !important; box-shadow: 0 0 0 ${RING_GAP}px #fff !important; scroll-margin: 16px; }
  [data-edit-inset]:focus-visible { outline-offset: -${RING_LINE}px !important; box-shadow: inset 0 0 0 ${RING_WIDTH}px #fff !important; }
`;

const createLineInput = ({ source, value, kind, onInput }) => {
  const isText = kind === "text";
  // An embedded image is thousands of characters that nobody can edit.
  const isEmbedded = source.startsWith("data:");
  const input = document.createElement(isText ? "textarea" : "input");
  if (isText) input.rows = 1;
  else input.type = "text";
  if (kind === "url") input.spellcheck = false;
  if (isEmbedded) {
    input.placeholder = "Paste a link to replace it";
  }
  input.value = value.startsWith("data:") ? "" : value;
  input.addEventListener("input", () =>
    onInput(isEmbedded && !input.value ? source : input.value),
  );
  return input;
};

const SECTION_ACTIONS = {
  up: { name: "move", message: "Section moved up." },
  down: { name: "move", message: "Section moved down." },
  duplicate: { name: "duplicate", message: "Section duplicated." },
  remove: { name: "remove", message: "Section removed." },
};

// Whether a focus ring around the element would be cut off, by the edge of the
// frame or by a parent that hides its overflow, such as a rounded card.
const isRingClipped = (element) => {
  const view = element.ownerDocument.defaultView;
  const ring = element.getBoundingClientRect();
  const isOutside = ({ left, top, right, bottom }) =>
    ring.left - RING_WIDTH < left ||
    ring.top - RING_WIDTH < top ||
    ring.right + RING_WIDTH > right ||
    ring.bottom + RING_WIDTH > bottom;
  const page = { left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight };
  if (isOutside(page)) return true;
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflow } = view.getComputedStyle(node);
    if (overflow !== "visible" && isOutside(node.getBoundingClientRect())) return true;
  }
  return false;
};

const isOpenKey = ({ key, ctrlKey, metaKey, altKey }) =>
  (key === "Enter" || key === " ") && !ctrlKey && !metaKey && !altKey;

export const initElementPanel = ({ edits, arrangement, onChange, onSelect }) => {
  const emailSettings = document.getElementById("email-settings");
  const inboxPreview = document.getElementById("inbox-preview");
  const frame = document.getElementById("template-frame");
  const panel = document.getElementById("element-panel");
  const scroller = document.getElementById("rail-body");
  const rail = document.getElementById("customize-panel");
  const toggle = document.getElementById("rail-toggle");
  const toggleLabel = document.getElementById("rail-toggle-label");
  const title = document.getElementById("element-title");
  const fieldList = document.getElementById("element-fields");
  const hint = document.getElementById("element-hint");
  const sectionControls = document.getElementById("section-controls");
  const sectionLabel = document.getElementById("section-label");
  const sectionButtons = document.getElementById("section-buttons");
  const sectionNote = document.getElementById("section-note");
  const undoButton = document.getElementById("undo");

  let source = null;
  let containers = [];
  let writtenLink = null;
  let frameDocument = null;
  // target is what was clicked. The selected element can be one behind it, such
  // as the card, while the section is still the one around the target.
  let target = null;
  let selected = null;
  let section = null;
  // What was just done to a section, until something else is selected.
  let sectionChange = {};
  let needsReveal = false;
  // The element that has the keyboard focus in the email, or had it last.
  let focusedRef = null;
  // Where Enter or Space went down in the email. A release alone opens nothing.
  let pressed = null;
  let missed = new Set();
  let inboxPreviewKey = null;
  const controls = new Map();

  const findMarked = (id) =>
    frameDocument?.querySelector(`[data-edit-id="${id}"]`);

  // While the email is being redrawn, or before a new duplicate is in it, only
  // the frame can take the focus, and attach passes it on.
  const focusEmail = (ref) => {
    focusedRef = ref;
    frame.focus();
    findMarked(ref)?.focus();
  };

  const mark = (attribute, id) => {
    frameDocument
      ?.querySelectorAll(`[${attribute}]`)
      .forEach((element) => element.removeAttribute(attribute));
    if (id === null) return;
    findMarked(id)?.setAttribute(attribute, "");
  };

  // What to fix about a link or about the text that writes one out.
  const getWarning = (key, mismatches) => {
    const { property } = parseKey(key);
    const isLink = property === "href" || property === "src";
    const scheme = isLink && getMissingScheme(edits.get(key) ?? "");
    if (scheme) return `Add ${scheme} so this link works.`;
    if (!mismatches.has(key)) return "";
    const other = mismatches.get(key);
    if (!isLink && !other) return "The button has no link.";
    // Either one can be the outdated one, so this does not say which to change.
    return isLink
      ? `The email also shows this link as text, and there it is ${other}. Both should match.`
      : `The button's link is ${other}. Both should match.`;
  };

  const syncFields = () => {
    const mismatches = findLinkMismatches(
      writtenLink,
      containers,
      arrangement.layout,
      edits,
    );
    controls.forEach(({ note, noteText, reset, warning }, key) => {
      const lines = [noteText, missed.has(key) ? "Plain text not updated." : ""];
      note.textContent = lines.filter(Boolean).join(" ");
      note.hidden = !note.textContent;
      reset.hidden = !edits.has(key);
      if (!warning) return;
      const message = getWarning(key, mismatches);
      // Writing the same text again would make a screen reader repeat it.
      if (warning.textContent !== message) warning.textContent = message;
      warning.hidden = !message;
    });
  };

  // On a phone a warning can be below the part of the panel that shows.
  const revealWarning = () =>
    fieldList
      .querySelector(".customize-error:not([hidden])")
      ?.scrollIntoView({ block: "nearest" });

  const actionButton = (action) =>
    sectionButtons.querySelector(`[data-section-action="${action}"]`);

  const syncSection = () => {
    const { message, ref } = sectionChange;
    sectionControls.hidden = !section && !message;
    sectionLabel.hidden = !section;
    sectionButtons.hidden = !section;
    if (section) {
      const { layout } = arrangement;
      const isPossible = {
        up: moveSection(layout, section, -1),
        down: moveSection(layout, section, 1),
        duplicate: true,
        remove: removeSection(layout, section),
      };
      // A disabled button would drop the keyboard focus after the last move.
      Object.entries(isPossible).forEach(([action, result]) =>
        actionButton(action).setAttribute("aria-disabled", String(!result)),
      );
    }
    const isMissed = missed.has(`section:${section?.ref ?? ref}`);
    const note = [message, isMissed ? "Plain text not updated." : ""]
      .filter(Boolean)
      .join(" ");
    if (sectionNote.textContent !== note) sectionNote.textContent = note;
    sectionNote.hidden = !note;
  };

  // Where Tab goes on after a section is removed. The line beside it can be
  // gone too, and with it a place that Tab stopped at.
  const findStopBeside = ({ ref }, nextLayout) => {
    const removed = findMarked(ref);
    // A new duplicate can be removed before it is in the email.
    if (!removed) return focusedRef;
    const stops = [...frameDocument.querySelectorAll("[tabindex]")];
    const isLeft = ({ dataset }) => isPresent(containers, nextLayout, dataset.editId);
    const last = stops.findLastIndex((stop) => removed.contains(stop));
    const stop = stops.slice(last + 1).find(isLeft) ?? stops.findLast(isLeft);
    return stop.dataset.editId;
  };

  const changeSection = (action, isKeyboard) => {
    const { layout } = arrangement;
    const { name, message } = SECTION_ACTIONS[action];
    const before = { name: `${name} section`, target };
    let next;
    let nextTarget = target;
    if (action === "duplicate") {
      const copy = arrangement.copyCount + 1;
      next = duplicateSection(layout, section, copy);
      arrangement.copyCount = copy;
      copyEdits(edits, layout, section, copy);
      nextTarget = toCopy(target, copy);
    } else if (action === "remove") {
      next = removeSection(layout, section);
      if (next) focusedRef = findStopBeside(section, next);
      nextTarget = null;
    } else {
      next = moveSection(layout, section, action === "up" ? -1 : 1);
    }
    if (!next) return;
    arrangement.layout = next;
    needsReveal = true;
    select(nextTarget, { message, ref: section.ref });
    onChange(before);
    // The buttons are gone, so a keyboard user would lose their place.
    if (action === "remove" && isKeyboard) undoButton.focus();
  };

  // Holding Enter would press the button again, or the one that gets the focus.
  [sectionControls, undoButton].forEach((element) =>
    element.addEventListener("keydown", (event) => {
      if (event.repeat && isOpenKey(event)) event.preventDefault();
    }),
  );

  sectionButtons.addEventListener("click", (event) => {
    const button = event.target.closest("[data-section-action]");
    if (!button || button.getAttribute("aria-disabled") === "true") return;
    changeSection(button.dataset.sectionAction, event.detail === 0);
  });

  const reportEdit = ({ label, key: fieldKey }, { name = "change", key } = {}) =>
    onChange({
      name: `${label.toLowerCase()} ${name}`,
      key,
      // The inbox preview can be edited whatever is selected.
      target: fieldKey === inboxPreviewKey ? undefined : target,
    });

  const setEdit = (field, value) => {
    // A chosen color is kept even when it matches, so a later brand color
    // change leaves it alone.
    if (field.kind !== "color" && value === field.source) edits.delete(field.key);
    else edits.set(field.key, value);
    reportEdit(field, { key: field.key });
    const { warning } = controls.get(field.key);
    const wasHidden = warning?.hidden;
    syncFields();
    if (wasHidden) revealWarning();
  };

  const renderField = (field) => {
    const inputId = `field-${field.key.replace(":", "-")}`;
    const { head, text, reset } = createFieldHead({
      tag: "label",
      label: field.label,
      onReset: ({ isKeyboard }) => {
        edits.delete(field.key);
        reportEdit(field, { name: "reset" });
        refresh();
        revealWarning();
        if (isKeyboard) document.getElementById(inputId)?.focus();
      },
    });
    const wrapper = document.createElement("div");
    wrapper.className = "field";
    wrapper.append(head);

    const onInput = (value) =>
      setEdit(
        field,
        field.key === inboxPreviewKey ? value.replace(/\s*\n\s*/g, " ") : value,
      );
    let input;
    if (field.kind === "color") {
      const color = createColorInput({ ...field, onInput });
      input = color.row.querySelector('input[type="text"]');
      wrapper.append(color.row, color.error);
    } else {
      input = createLineInput({ ...field, onInput });
      wrapper.append(input);
    }
    input.id = inputId;
    text.htmlFor = inputId;

    let warning = null;
    if (field.kind === "url" || field.kind === "text") {
      warning = document.createElement("p");
      warning.className = "customize-error";
      warning.hidden = true;
      warning.setAttribute("role", "status");
      wrapper.append(warning);
    }

    const note = document.createElement("p");
    note.className = "field-note";
    wrapper.append(note);
    controls.set(field.key, { note, noteText: field.note, reset, warning });
    return wrapper;
  };

  const renderInboxPreview = () => {
    const field = describeInboxPreview(source, edits);
    inboxPreviewKey = field?.key ?? null;
    inboxPreview.replaceChildren(...(field ? [renderField(field)] : []));
    emailSettings.hidden = false;
  };

  const select = (ref, change = {}) => {
    const { layout } = arrangement;
    target = ref !== null && isPresent(containers, layout, ref) ? ref : null;
    selected = target && describeRef(source, containers, target, edits);
    section = target && findSection(containers, layout, target);
    sectionChange = change;
    controls.forEach((_, key) => {
      if (key !== inboxPreviewKey) controls.delete(key);
    });
    panel.hidden = false;
    title.hidden = !selected;
    // Writing the same title again would make a screen reader repeat it.
    const label = selected?.label ?? "";
    if (title.textContent !== label) title.textContent = label;
    fieldList.replaceChildren(...(selected?.fields ?? []).map(renderField));
    hint.textContent = selected || section
      ? "Click anything else in the email to edit it."
      : "Click anything in the email to edit it.";
    mark("data-edit-section", section?.ref ?? null);
    mark("data-edit-selected", selected?.id ?? null);
    syncFields();
    syncSection();
  };

  // Shows the current values after an undo or a brand color changed them.
  const refresh = (ref = target) => {
    renderInboxPreview();
    syncFields();
    select(ref);
  };

  // On a narrow screen the panel shares the height with the email, so it can be
  // hidden. On a wide one it always shows.
  const setOpen = (isOpen) => {
    rail.classList.toggle("is-open", isOpen);
    toggleLabel.textContent = isOpen ? "Hide" : "Edit this email";
  };
  toggle.addEventListener("click", () => {
    setOpen(!rail.classList.contains("is-open"));
    scroller.scrollTop = 0;
  });

  const findRef = (element) =>
    (source && element.closest?.("[data-edit-id]")?.dataset.editId) || null;

  const findHovered = (element) => {
    const ref = findRef(element);
    return ref && (describeRef(source, containers, ref, edits)?.id ?? null);
  };

  const deselect = () => {
    if (target) select(null);
  };
  // Removing a section by keyboard moves the focus to the Undo button.
  [panel, undoButton].forEach((element) =>
    element.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      focusEmail(selected?.id ?? focusedRef);
      deselect();
    }),
  );

  const openElement = (ref, { isKeyboard }) => {
    select(ref);
    if (!target) return;
    const wasHidden = !scroller.offsetHeight;
    setOpen(true);
    // The panel has just covered the lower part of the email.
    if (wasHidden) {
      frameDocument
        .querySelector("[data-edit-selected]")
        ?.scrollIntoView({ block: "nearest" });
    }
    // On a short panel the brand colors can push the fields out of view.
    scroller.scrollTop = panel.offsetTop;
    if (!isKeyboard) return revealWarning();
    const field = fieldList.firstElementChild;
    if (!field) return;
    field.querySelector("label").control.focus({ preventScroll: true });
    // Shows the whole field, or the start of one that is taller than the panel.
    field.scrollIntoView({ block: "nearest" });
  };

  // Everything a click can pick becomes a Tab stop, in the order of the email.
  const addTabStops = (doc) => {
    doc.querySelectorAll("[data-edit-id]").forEach((node) => {
      const ref = node.dataset.editId;
      const element = describeRef(source, containers, ref, edits);
      if (element?.id !== ref) return;
      node.tabIndex = 0;
      node.setAttribute(
        "aria-description",
        `${element.label}, press Enter to edit`,
      );
    });
  };

  return {
    deselect,
    refresh,
    // Selects what the undone change was made to, unless it had no element.
    showUndone: (ref) => {
      needsReveal = true;
      refresh(ref);
      const { layout } = arrangement;
      if (focusedRef !== null && !isPresent(containers, layout, focusedRef)) {
        focusedRef = target;
      }
    },
    countChanges: () => countChanges(containers, arrangement.layout, edits),
    selectMainElement: () => {
      const main = findMainElement(source);
      select(main && String(main.id));
    },
    // Runs once the email has its new height, or there may be nowhere to scroll.
    revealSection: () => {
      if (!needsReveal) return;
      needsReveal = false;
      frameDocument
        ?.querySelector("[data-edit-section]")
        ?.scrollIntoView({ block: "nearest" });
    },
    setSource: (html) => {
      source = parseEmail(html);
      containers = findSections(source);
      writtenLink = findWrittenLink(source);
      refresh();
    },
    setMissed: (keys) => {
      missed = keys;
      syncFields();
      syncSection();
    },
    // Each render replaces the document in the frame, so this runs every time.
    attach: (doc) => {
      frameDocument = doc;
      const sheet = new doc.defaultView.CSSStyleSheet();
      sheet.replaceSync(HIGHLIGHT_CSS);
      doc.adoptedStyleSheets = [sheet];

      doc.addEventListener("click", (event) => {
        // The email's own links would replace the preview.
        event.preventDefault();
        onSelect();
        const ref = findRef(event.target);
        // A screen reader clicks without a mouse, which leaves the detail at 0.
        if (ref) openElement(ref, { isKeyboard: event.detail === 0 });
      });
      doc.addEventListener("keydown", (event) => {
        if (event.key === "Escape") deselect();
        // Enter would also click a link, and Space would scroll the page.
        if (!isOpenKey(event)) return;
        event.preventDefault();
        pressed = event.target;
      });
      // Opening on the key press would let a held key repeat into the field.
      doc.addEventListener("keyup", (event) => {
        const isPress = isOpenKey(event) && event.target === pressed;
        const ref = isPress ? findRef(event.target) : null;
        if (!ref) return;
        onSelect();
        openElement(ref, { isKeyboard: true });
      });
      doc.addEventListener("focusin", (event) => {
        focusedRef = event.target.dataset.editId ?? null;
        event.target.toggleAttribute("data-edit-inset", isRingClipped(event.target));
      });
      doc.addEventListener("mouseover", (event) =>
        mark("data-edit-hover", findHovered(event.target)),
      );
      doc.documentElement.addEventListener("mouseleave", () =>
        mark("data-edit-hover", null),
      );
      mark("data-edit-section", section?.ref ?? null);
      mark("data-edit-selected", selected?.id ?? null);

      addTabStops(doc);
      // A redraw right after leaving the panel would drop the focus.
      if (focusedRef !== null && document.activeElement === frame) {
        findMarked(focusedRef)?.focus({ preventScroll: true });
      }
    },
  };
};
