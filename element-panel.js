// Lets people pick an element in the preview, with a click or with Tab and
// Enter, and edit it in the side panel.

import { createColorInput, createFieldHead } from "./customizer.js";
import {
  describeElement,
  describeInboxPreview,
  findMainElement,
  getMissingScheme,
  parseEmail,
} from "./email-edits.js";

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

export const initElementPanel = ({ edits, onChange, onSelect }) => {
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

  let source = null;
  let frameDocument = null;
  let selected = null;
  // The element that has the keyboard focus in the email, or had it last.
  let focusedId = null;
  let missed = new Set();
  let inboxPreviewKey = null;
  const controls = new Map();

  const findMarked = (id) =>
    frameDocument?.querySelector(`[data-edit-id="${id}"]`);

  const mark = (attribute, id) => {
    frameDocument
      ?.querySelectorAll(`[${attribute}]`)
      .forEach((element) => element.removeAttribute(attribute));
    if (id === null) return;
    findMarked(id)?.setAttribute(attribute, "");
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
  panel.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !selected) return;
    setOpen(false);
    // Deselecting removes the field that has the focus. While the email is being
    // redrawn only the frame can take it, and attach passes it on.
    focusedId = selected.id;
    frame.focus();
    findMarked(selected.id)?.focus();
    deselect();
  });

  const openElement = (element, { isKeyboard }) => {
    select(element);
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
    if (!isKeyboard) return;
    const field = fieldList.firstElementChild;
    field.querySelector("label").control.focus({ preventScroll: true });
    // Shows the whole field, or the start of one that is taller than the panel.
    field.scrollIntoView({ block: "nearest" });
  };

  // Everything a click can pick becomes a Tab stop, in the order of the email.
  const addTabStops = (doc) => {
    doc.querySelectorAll("[data-edit-id]").forEach((node) => {
      const element = findElement(node);
      if (element?.id !== Number(node.dataset.editId)) return;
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
        // A screen reader clicks without a mouse, which leaves the detail at 0.
        if (element) openElement(element, { isKeyboard: event.detail === 0 });
      });
      doc.addEventListener("keydown", (event) => {
        if (event.key === "Escape") deselect();
        // Enter would also click a link, and Space would scroll the page.
        if (isOpenKey(event)) event.preventDefault();
      });
      // Opening on the key press would let a held key repeat into the field.
      doc.addEventListener("keyup", (event) => {
        const element = isOpenKey(event) ? findElement(event.target) : null;
        if (!element) return;
        onSelect();
        openElement(element, { isKeyboard: true });
      });
      doc.addEventListener("focusin", (event) => {
        focusedId = event.target.dataset.editId ?? null;
        event.target.toggleAttribute("data-edit-inset", isRingClipped(event.target));
      });
      doc.addEventListener("mouseover", (event) =>
        mark("data-edit-hover", findElement(event.target)?.id ?? null),
      );
      doc.documentElement.addEventListener("mouseleave", () =>
        mark("data-edit-hover", null),
      );
      mark("data-edit-selected", selected?.id ?? null);

      addTabStops(doc);
      // A redraw right after leaving the panel would drop the focus.
      if (focusedId !== null && document.activeElement === frame) {
        findMarked(focusedId)?.focus({ preventScroll: true });
      }
    },
  };
};
