// Lets people click an element in the preview and edit it in the side panel.

import { createColorInput, createFieldHead } from "./customizer.js";
import {
  describeElement,
  describeInboxPreview,
  findMainElement,
  getMissingScheme,
  parseEmail,
} from "./email-edits.js";

// Without the pointer cursor, Safari on iPhone ignores taps on plain text.
const HIGHLIGHT_CSS = `
  [data-edit-id] { cursor: pointer; }
  [data-edit-empty] { outline: 1px dashed #98a2b3; outline-offset: 2px; }
  [data-edit-empty]::after { content: "Empty text"; font: 500 13px/1.4 Arial, sans-serif; opacity: 0.7; }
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

export const initElementPanel = ({ edits, onChange, onSelect }) => {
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

  let source = null;
  let frameDocument = null;
  let selected = null;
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

  const select = (element) => {
    selected = element;
    controls.forEach((_, key) => {
      if (key !== inboxPreviewKey) controls.delete(key);
    });
    panel.hidden = false;
    title.hidden = !selected;
    // Writing the same title again would make a screen reader repeat it.
    const label = selected?.label ?? "";
    if (title.textContent !== label) title.textContent = label;
    fieldList.replaceChildren(...(selected?.fields ?? []).map(renderField));
    hint.textContent = selected
      ? "Click anything else in the email to edit it."
      : "Click anything in the email to edit it.";
    mark("data-edit-selected", selected?.id ?? null);
    syncFields();
  };

  // Shows the current values after an undo or a brand color changed them.
  const refresh = () => {
    renderInboxPreview();
    syncFields();
    if (selected) select(describeElement(source, selected.id, edits));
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

  const findElement = (target) => {
    const marked = target.closest?.("[data-edit-id]");
    return marked && source
      ? describeElement(source, Number(marked.dataset.editId), edits)
      : null;
  };

  const deselect = () => {
    if (selected) select(null);
  };
  const onKeydown = (event) => {
    if (event.key === "Escape") deselect();
  };
  panel.addEventListener("keydown", onKeydown);

  return {
    deselect,
    refresh,
    selectMainElement: () => select(findMainElement(source)),
    setSource: (html) => {
      source = parseEmail(html);
      refresh();
    },
    setMissed: (keys) => {
      missed = keys;
      syncFields();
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
        const element = findElement(event.target);
        if (!element) return;
        select(element);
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
        mark("data-edit-hover", findElement(event.target)?.id ?? null),
      );
      doc.documentElement.addEventListener("mouseleave", () =>
        mark("data-edit-hover", null),
      );
      doc.addEventListener("keydown", onKeydown);
      mark("data-edit-selected", selected?.id ?? null);
    },
  };
};
