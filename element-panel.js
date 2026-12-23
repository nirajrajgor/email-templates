// Lets people click an element in the preview, and edit it or the section around
// it in the side panel.

import { createColorInput, createFieldHead } from "./customizer.js";
import {
  describeInboxPreview,
  findMainElement,
  getMissingScheme,
  parseEmail,
} from "./email-edits.js";
import {
  copyEdits,
  countChanges,
  describeRef,
  duplicateSection,
  findSection,
  findSections,
  isPresent,
  moveSection,
  removeSection,
  toCopy,
} from "./email-sections.js";

// Without the pointer cursor, Safari on iPhone ignores taps on plain text.
const HIGHLIGHT_CSS = `
  [data-edit-id] { cursor: pointer; }
  [data-edit-empty] { outline: 1px dashed #98a2b3; outline-offset: 2px; }
  [data-edit-empty]::after { content: "Empty text"; font: 500 13px/1.4 Arial, sans-serif; opacity: 0.7; }
  [data-edit-section] { outline: 1px dashed #2563eb; outline-offset: -1px; scroll-margin: 16px; }
  [data-edit-hover] { outline: 1px solid #2563eb; outline-offset: 2px; }
  [data-edit-selected] { outline: 2px solid #2563eb; outline-offset: 2px; scroll-margin: 16px; }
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
  up: { name: "move", done: "Section moved up." },
  down: { name: "move", done: "Section moved down." },
  duplicate: { name: "duplicate", done: "Section duplicated." },
  remove: { name: "remove", done: "Section removed." },
};

export const initElementPanel = ({ edits, arrangement, onChange, onSelect }) => {
  const emailSettings = document.getElementById("email-settings");
  const inboxPreview = document.getElementById("inbox-preview");
  const panel = document.getElementById("element-panel");
  const scroller = document.getElementById("rail-body");
  const rail = document.getElementById("customize-panel");
  const toggle = document.getElementById("rail-toggle");
  const toggleLabel = document.getElementById("rail-toggle-label");
  const title = document.getElementById("element-title");
  const fieldList = document.getElementById("element-fields");
  const hint = document.getElementById("element-hint");
  const sectionControls = document.getElementById("section-controls");
  const sectionButtons = document.getElementById("section-buttons");
  const sectionNote = document.getElementById("section-note");

  let source = null;
  let containers = [];
  let frameDocument = null;
  // target is what was clicked. The selected element can be one behind it, such
  // as the card, while the section is still the one around the target.
  let target = null;
  let selected = null;
  let section = null;
  let sectionMessage = "";
  let needsReveal = false;
  let missed = new Set();
  let inboxPreviewKey = null;
  const controls = new Map();

  const mark = (attribute, id) => {
    frameDocument
      ?.querySelectorAll(`[${attribute}]`)
      .forEach((element) => element.removeAttribute(attribute));
    if (id === null) return;
    frameDocument
      ?.querySelector(`[data-edit-id="${id}"]`)
      ?.setAttribute(attribute, "");
  };

  const syncFields = () => {
    controls.forEach(({ note, noteText, undo, warning }, key) => {
      const lines = [noteText, missed.has(key) ? "Plain text not updated." : ""];
      note.textContent = lines.filter(Boolean).join(" ");
      note.hidden = !note.textContent;
      undo.hidden = !edits.has(key);
      if (!warning) return;
      const scheme = getMissingScheme(edits.get(key) ?? "");
      warning.textContent = scheme ? `Add ${scheme} so this link works.` : "";
      warning.hidden = !scheme;
    });
  };

  const sectionHead = createFieldHead({
    label: "Section",
    onUndo: ({ isKeyboard }) => undoSectionChange(isKeyboard),
  });
  sectionControls.prepend(sectionHead.head);

  const actionButton = (action) =>
    sectionButtons.querySelector(`[data-section-action="${action}"]`);

  const syncSection = () => {
    const last = arrangement.history.at(-1);
    sectionControls.hidden = !section && !last;
    sectionButtons.hidden = !section;
    sectionHead.undo.hidden = !last;
    if (last) {
      sectionHead.undo.setAttribute("aria-label", `Undo ${last.name} section`);
    }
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
    const isMissed =
      (section && missed.has(`section:${section.ref}`)) ||
      (last?.name === "remove" && missed.has(`section:${last.ref}`));
    const note = [sectionMessage, isMissed ? "Plain text not updated." : ""]
      .filter(Boolean)
      .join(" ");
    if (sectionNote.textContent !== note) sectionNote.textContent = note;
    sectionNote.hidden = !note;
  };

  const setLayout = (layout, nextTarget, message) => {
    arrangement.layout = layout;
    select(nextTarget);
    sectionMessage = message;
    needsReveal = true;
    onChange();
    syncSection();
  };

  const changeSection = (action, isKeyboard) => {
    const { layout, history } = arrangement;
    const { name, done } = SECTION_ACTIONS[action];
    const before = { layout, target, name, ref: section.ref };
    let next;
    let nextTarget = target;
    if (action === "duplicate") {
      const copy = arrangement.copyCount + 1;
      next = duplicateSection(layout, section, copy);
      arrangement.copyCount = copy;
      copyEdits(edits, section, copy);
      nextTarget = toCopy(target, copy);
    } else if (action === "remove") {
      next = removeSection(layout, section);
      nextTarget = null;
    } else {
      next = moveSection(layout, section, action === "up" ? -1 : 1);
    }
    if (!next) return;
    arrangement.history = [...history, before];
    setLayout(next, nextTarget, done);
    // The buttons are gone, so a keyboard user would lose their place.
    if (action === "remove" && isKeyboard) sectionHead.undo.focus();
  };

  const undoSectionChange = (isKeyboard) => {
    const last = arrangement.history.at(-1);
    arrangement.history = arrangement.history.slice(0, -1);
    setLayout(last.layout, last.target, "Section change undone.");
    if (isKeyboard && sectionHead.undo.hidden) actionButton("duplicate").focus();
  };

  sectionButtons.addEventListener("click", (event) => {
    const button = event.target.closest("[data-section-action]");
    if (!button || button.getAttribute("aria-disabled") === "true") return;
    changeSection(button.dataset.sectionAction, event.detail === 0);
  });

  const setEdit = (field, value) => {
    // A chosen color is kept even when it matches, so a later brand color
    // change leaves it alone.
    if (field.kind !== "color" && value === field.source) edits.delete(field.key);
    else edits.set(field.key, value);
    onChange();
    syncFields();
  };

  const renderField = (field) => {
    const inputId = `field-${field.key.replace(":", "-")}`;
    const { head, text, undo } = createFieldHead({
      tag: "label",
      label: field.label,
      onUndo: ({ isKeyboard }) => {
        edits.delete(field.key);
        onChange();
        refresh();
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
    if (field.kind === "url") {
      warning = document.createElement("p");
      warning.className = "customize-error";
      warning.setAttribute("role", "status");
      wrapper.append(warning);
    }

    const note = document.createElement("p");
    note.className = "field-note";
    wrapper.append(note);
    controls.set(field.key, { note, noteText: field.note, undo, warning });
    return wrapper;
  };

  const renderInboxPreview = () => {
    const field = describeInboxPreview(source, edits);
    inboxPreviewKey = field?.key ?? null;
    inboxPreview.replaceChildren(...(field ? [renderField(field)] : []));
    emailSettings.hidden = false;
  };

  const select = (ref) => {
    const { layout } = arrangement;
    target = ref !== null && isPresent(containers, layout, ref) ? ref : null;
    selected = target && describeRef(source, containers, target, edits);
    section = target && findSection(containers, layout, target);
    sectionMessage = "";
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
  const refresh = () => {
    renderInboxPreview();
    syncFields();
    select(target);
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
  const onKeydown = (event) => {
    if (event.key === "Escape") deselect();
  };
  panel.addEventListener("keydown", onKeydown);

  return {
    deselect,
    refresh,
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
        if (!ref) return;
        select(ref);
        if (!target || (!selected && !section)) return;
        const wasHidden = !scroller.offsetHeight;
        setOpen(true);
        // The panel has just covered the lower part of the email.
        if (wasHidden) {
          doc
            .querySelector("[data-edit-selected]")
            ?.scrollIntoView({ block: "nearest" });
        }
        // On a short panel the brand colors can push the fields out of view.
        scroller.scrollTop = panel.offsetTop;
      });
      doc.addEventListener("mouseover", (event) =>
        mark("data-edit-hover", findHovered(event.target)),
      );
      doc.documentElement.addEventListener("mouseleave", () =>
        mark("data-edit-hover", null),
      );
      doc.addEventListener("keydown", onKeydown);
      mark("data-edit-section", section?.ref ?? null);
      mark("data-edit-selected", selected?.id ?? null);
    },
  };
};
