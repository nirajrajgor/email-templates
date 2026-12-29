// Lets people pick an element in the preview, with a click or with Tab and
// Enter, and edit it or the section around it in the side panel. In a list, the
// section is the row.

import { findClickedPlace, readPress } from "./click-place.js";
import { createColorInput, createFieldHead } from "./customizer.js";
import { getMissingScheme, isLinkProperty, isLocalFile, isSvgLink } from "../email/email-edits.js";
import { isListBlock, isRow, parseKey } from "../email/email-sections.js";
import { createLogoOffer } from "./logo-offer.js";
import { createLogoThumb } from "./logo-thumb.js";
import { countHardToRead, createReadNote } from "./read-note.js";
import { listMarks, toText } from "../email/rich-text.js";
import { createTextBox } from "./text-box.js";

// The keyboard focus ring: a blue line with a white one inside it, which keeps
// it visible on a blue button or a dark card.
const RING_LINE = 3;
const RING_GAP = 2;
const RING_WIDTH = RING_LINE + RING_GAP;

// Without the pointer cursor, Safari on iPhone ignores taps on plain text.
const HIGHLIGHT_CSS = `
  [data-edit-id] { cursor: pointer; }
  /* A drag would take the link along, instead of selecting its words. */
  a { -webkit-user-drag: none; }
  [data-edit-empty] { outline: 1px dashed #98a2b3; outline-offset: 2px; }
  [data-edit-empty]::after { content: "Empty text"; font: 500 13px/1.4 Arial, sans-serif; opacity: 0.7; }
  [data-edit-section] { outline: 1px dashed #2563eb; outline-offset: -1px; scroll-margin: 16px; }
  /* Some pictures have a style that turns the outline off. */
  [data-edit-hover] { outline: 1px solid #2563eb !important; outline-offset: 2px; }
  [data-edit-selected] { outline: 2px solid #2563eb !important; outline-offset: 2px; scroll-margin: 16px; }
  [data-edit-id]:focus-visible { outline: ${RING_LINE}px solid #2563eb !important; outline-offset: ${RING_GAP}px !important; box-shadow: 0 0 0 ${RING_GAP}px #fff !important; scroll-margin: 16px; }
  [data-edit-inset]:focus-visible { outline-offset: -${RING_LINE}px !important; box-shadow: inset 0 0 0 ${RING_WIDTH}px #fff !important; }
`;

const HINT = "Click anything in the email to edit it here.";
// With a mouse, a click on a text is enough to type. A tap is not, see startTyping.
const TYPE_HINT = "Click any text in the email and type. Click anything else to edit it here.";
const canType = window.matchMedia("(pointer: fine)");

// An embedded image is thousands of characters that nobody can edit.
const showLink = (link) => (link.startsWith("data:") ? "" : link);

const createLineInput = ({ source, value, kind, onInput }) => {
  const isText = kind === "text";
  const isEmbedded = source.startsWith("data:");
  const input = document.createElement(isText ? "textarea" : "input");
  if (isText) input.rows = 1;
  else input.type = "text";
  if (kind === "url") input.spellcheck = false;
  if (isEmbedded) {
    input.placeholder = "Paste a link to replace it";
  }
  input.value = showLink(value);
  input.addEventListener("input", () =>
    onInput(isEmbedded && !input.value ? source : input.value),
  );
  return input;
};

const SECTION_ACTIONS = {
  up: { name: "move", done: "moved up" },
  down: { name: "move", done: "moved down" },
  duplicate: { name: "duplicate", done: "duplicated" },
  remove: { name: "remove", done: "removed" },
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

const nameSection = (section) => (isRow(section) ? "Row" : "Section");

const idOf = (key) => `field-${key.replace(":", "-")}`;

const isOpenKey = ({ key, ctrlKey, metaKey, altKey }) =>
  (key === "Enter" || key === " ") && !ctrlKey && !metaKey && !altKey;

export const initElementPanel = ({
  email,
  onChange,
  onSelect,
  onOpenName,
  hasPictureFailed,
  hasPictureLoaded,
  isPictureUsable,
  getLogoPicture,
}) => {
  const emailSettings = document.getElementById("email-settings");
  const emailLogo = document.getElementById("email-logo");
  const brandColors = document.getElementById("brand-colors");
  const inboxPreview = document.getElementById("inbox-preview");
  const linkCheck = document.getElementById("link-check");
  const linkCount = document.getElementById("link-count");
  const nextLinkButton = document.getElementById("next-link");
  const readCheck = document.getElementById("read-check");
  const readCount = document.getElementById("read-count");
  const nextReadButton = document.getElementById("next-read");
  const frame = document.getElementById("template-frame");
  const scroller = document.getElementById("rail-body");
  const rail = document.getElementById("customize-panel");
  const toggle = document.getElementById("rail-toggle");
  const toggleLabel = document.getElementById("rail-toggle-label");
  const head = document.getElementById("panel-head");
  const showEmailButton = document.getElementById("show-email");
  const title = document.getElementById("panel-title");
  const hint = document.getElementById("email-hint");
  const fieldList = document.getElementById("element-fields");
  const sectionControls = document.getElementById("section-controls");
  const sectionLabel = document.getElementById("section-label");
  const sectionButtons = document.getElementById("section-buttons");
  const sectionNote = document.getElementById("section-note");
  const undoButton = document.getElementById("undo");

  let frameDocument = null;
  // target is what was clicked. The selected element can be one behind it, such
  // as the card, while the section is still the one around the target.
  let target = null;
  let selected = null;
  let section = null;
  // What was just done to a section, until something else is selected.
  let sectionMessage = "";
  let needsReveal = false;
  // The element that has the keyboard focus in the email, or had it last.
  let focusedRef = null;
  // Whether that element shows its focus ring, which it has to keep in a redraw.
  let hasRing = false;
  // Where Enter or Space went down in the email. A release alone opens nothing.
  let pressed = null;
  let inboxPreviewKey = null;
  // The key of the logo in the email settings, while those show. It is also the key of the
  // field that a click on that logo opens, and there is only one of the two at a time.
  let logoKey = null;
  // The link that "Show next" goes on from, when that is not the selected element.
  let shownLink = null;
  // What checkReadability found.
  let readability = { found: [], unchecked: [] };
  // The color that was just fixed, and what to say about it, until something else is
  // selected.
  let fixed = null;
  const controls = new Map();
  // The pictures that each logo had, by its ref, to find others that still have one.
  const pastLogos = new Map();
  // The logo that people were just asked for another version for.
  let wantedLogo = null;

  const findMarked = (id) =>
    frameDocument?.querySelector(`[data-edit-id="${id}"]`);

  // Before a new duplicate is in the email, only the frame can take the focus, and
  // the redraw passes it on.
  const focusEmail = (ref) => {
    focusedRef = ref;
    // After a click in the email, the browser would show no ring for this.
    hasRing = true;
    frame.focus();
    findMarked(ref)?.focus({ focusVisible: true });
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
    const isLink = isLinkProperty(property) || property === "src";
    const link = isLink ? email.getEdit(key) : undefined;
    if (link?.trim() === "") return "This link is empty.";
    if (link && property === "src" && isLocalFile(link)) {
      return "This file is on your computer, so nobody else can see it. Use a web address.";
    }
    const scheme = link && getMissingScheme(link);
    if (scheme) return `Add ${scheme} so this link works.`;
    if (link && property === "src") {
      if (hasPictureFailed(link)) return "This picture didn't load. Check the address.";
      if (isSvgLink(link)) return "Some versions of Outlook don't show SVG pictures. Use a PNG.";
    }
    if (!mismatches.has(key)) return "";
    const other = mismatches.get(key);
    if (!isLink && !other) return "The button has no link.";
    // Either one can be the outdated one, so this does not say which to change.
    return isLink
      ? `The email also shows this link as text, and there it is ${other}. Both should match.`
      : `The button's link is ${other}. Both should match.`;
  };

  const syncLinkCheck = (count) => {
    // The line stays when the last link is done, or the field and the buttons below
    // would jump away from under the pointer. The next click in the email hides it.
    if (count) linkCheck.hidden = false;
    nextLinkButton.hidden = !count;
    const need = count === 1 ? "link needs" : "links need";
    const text = count ? `${count} ${need} an address` : "All links have an address";
    if (linkCount.textContent !== text) linkCount.textContent = text;
  };

  const syncReadCheck = () => {
    const { found, unchecked } = readability;
    if (found.length) readCheck.hidden = false;
    // Nothing is left to say about an email that is back to how it was.
    else if (!email.countChanges()) readCheck.hidden = true;
    nextReadButton.hidden = !found.length;
    const isUnsure = !found.length && unchecked.length > 0;
    readCheck.classList.toggle("is-unsure", isUnsure);
    let text = "Your changes are easy to read";
    if (found.length) text = countHardToRead(found);
    else if (isUnsure) {
      text = unchecked.length === 1 ? "1 logo isn't checked" : `${unchecked.length} logos aren't checked`;
    }
    if (readCount.textContent !== text) readCount.textContent = text;
  };

  const syncReadNote = ({ readNote, offer }, key) => {
    const { found, unchecked } = readability;
    const item = found.find((other) => other.key === key);
    const isBlocked = unchecked.some(
      (logo) => logo.key === key && logo.isBlocked && logo.isOnDark,
    );
    let text = "";
    if (fixed?.key === key) ({ text } = fixed);
    else if (isBlocked && offer.wanted !== "light") {
      text = "We can't check this logo from here. The background is dark, so a light version works best.";
    }
    // Only a fixed text has a next one to go to.
    readNote.sync({ item, found: item || fixed ? found : [], text });
  };

  const findHard = (ref) => readability.found.find((item) => item.ref === ref);

  const syncLinkNote = ({ note, warning }, key, unfinished) => {
    const count = unfinished.length;
    const isUnfinished = unfinished.includes(key);
    const hasNext = unfinished.some((other) => other !== key);
    // A warning already says what is wrong with the link.
    const needsHint = isUnfinished && warning.hidden;
    let text = "";
    if (needsHint) {
      text = "This link goes nowhere yet. Paste its address here.";
    } else if (hasNext && email.isEdited(key)) {
      text = `${count} ${count === 1 ? "link" : "links"} left`;
    }
    note.text.textContent = text;
    note.root.hidden = !text;
    note.root.classList.toggle("is-count", !needsHint);
    // The next one can be right below, in the same text.
    const keys = selected?.fields.map((field) => field.key) ?? [];
    const isBelow = keys.slice(keys.indexOf(key) + 1).some((other) => unfinished.includes(other));
    note.button.hidden = !hasNext || isBelow;
  };

  // The logo in the email settings stands for all logos of the company.
  const syncLogo = () => {
    const { logos, brandCount } = email.findLogos();
    const { reset, warning, thumb, count, offer } = controls.get(logoKey);
    const [{ src, link, background }] = logos;
    reset.hidden = link === undefined;
    const isShown = link === undefined || hasPictureLoaded(link);
    thumb.sync({ src: isShown ? src : null, background: background ?? email.getBackground() });
    const changed = logos.filter((logo) => logo.link !== undefined).length;
    const all = `${logos.length} places`;
    let text = "";
    if (link === undefined) text = `Used in ${all} in this email.`;
    else {
      text = `Changed in ${changed === logos.length ? all : `${changed} of ${all}`}.`;
      if (brandCount) {
        text += ` The ${brandCount} Acme logos left are placeholders for other brands.`;
      }
    }
    count.hidden = logos.length === 1 || !offer.root.hidden || !warning.hidden;
    if (count.textContent !== text) count.textContent = text;
  };

  // What is said about the logo is above the colors, so those would jump while someone picks
  // one. It keeps its height until the colors are left, and hides when it needs more.
  const holdLogoNotes = (isHeld) => {
    const notes = controls.get(logoKey)?.notes;
    if (!notes) return;
    if (!isHeld) notes.style.height = "";
    else if (!notes.style.height) {
      notes.style.height = `${notes.getBoundingClientRect().height}px`;
    }
  };
  const syncLogoNotes = () => {
    const { notes } = controls.get(logoKey);
    const isCut = notes.style.height && notes.scrollHeight > notes.clientHeight + 1;
    notes.style.visibility = isCut ? "hidden" : "";
  };

  const syncFields = ({ isUndo = false } = {}) => {
    holdLogoNotes(!isUndo && brandColors.contains(document.activeElement));
    const mismatches = email.findLinkMismatches();
    const unfinished = email.findUnfinishedLinks(target);
    readability = email.checkReadability(getLogoPicture, target);
    syncLinkCheck(unfinished.length);
    syncReadCheck();
    // What a bar goes by depends on the text that was just typed.
    const described = target === null ? null : email.describe(target);
    described?.fields.forEach((field) => {
      const { key, kind, note, source } = field;
      const { root, fieldNote, source: shown } = controls.get(key) ?? {};
      // A new logo gets another description.
      if (root && kind === "line" && source !== shown) {
        root.replaceWith(renderField(field));
        return;
      }
      if (fieldNote && fieldNote.textContent !== note) fieldNote.textContent = note;
    });
    controls.forEach((control, key) => {
      const { reset, warning, note, offer } = control;
      reset.hidden = !email.isEdited(key);
      offer?.sync();
      if (control.readNote) syncReadNote(control, key);
      if (!warning) return;
      const message = getWarning(key, mismatches);
      // Writing the same text again would make a screen reader repeat it.
      if (warning.textContent !== message) warning.textContent = message;
      warning.hidden = !message;
      if (note) syncLinkNote(control, key, unfinished);
    });
    if (!logoKey) return;
    syncLogo();
    syncLogoNotes();
  };
  brandColors.addEventListener("focusout", ({ relatedTarget }) => {
    if (!brandColors.contains(relatedTarget)) setTimeout(syncFields);
  });

  // On a phone a warning can be below the part of the panel that shows.
  const revealWarning = (warning) => {
    if (!warning || warning.hidden) return;
    warning.scrollIntoView({ block: "nearest" });
    // The logo has fields above and below it, so its link could scroll out of view.
    const input = controls.get(logoKey)?.input;
    if (input && input === document.activeElement) input.scrollIntoView({ block: "nearest" });
  };

  const createLinkNote = (key) => {
    const root = document.createElement("p");
    root.className = "field-note link-note";
    const text = document.createElement("span");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "text-button";
    button.textContent = "Show next";
    button.addEventListener("click", () => openNextLink(key));
    root.append(text, button);
    return { root, text, button };
  };

  // People often change the name in one place first, so the way to change all of them
  // shows there too.
  const createNameNote = () => {
    const root = document.createElement("p");
    root.className = "field-note name-note";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "text-button";
    button.textContent = "Company name";
    button.addEventListener("click", onOpenName);
    root.append(`To change ${email.name.to} everywhere, use `, button);
    return root;
  };

  const renderLogoOffer = (ref) => {
    if (!pastLogos.has(ref)) pastLogos.set(ref, new Set());
    return createLogoOffer({
      ref,
      email,
      isUsable: isPictureUsable,
      isHeld: () => Boolean(findHard(ref)) || getLogoPicture(email.getEdit(`${ref}:src`)) === undefined,
      findHard,
      isUnchecked: (other) =>
        readability.unchecked.some(({ key, isBlocked, isOnDark }) =>
          key === `${other}:src` && isBlocked && isOnDark),
      pastLinks: pastLogos.get(ref),
      wanted: wantedLogo?.ref === ref ? wantedLogo.version : null,
      onReplace: (others) => {
        email.copyLogo(ref, others);
        onChange({ name: "other logo change", target });
        syncFields();
      },
      onShow: (other) => {
        findMarked(other)?.scrollIntoView({ block: "center" });
        mark("data-edit-hover", other);
      },
      onAddVersion: (other, version) => {
        wantedLogo = { ref: other, version };
        openElement(other, { isKeyboard: false });
        findMarked(other)?.scrollIntoView({ block: "nearest" });
        focusField(`${other}:src`);
      },
    });
  };

  const fixColors = (items) => {
    const { key } = findHard(selected.id);
    const count = items.length;
    const all = count === 2 ? "Both" : `All ${count}`;
    const { height } = controls.get(key).readNote.root.getBoundingClientRect();
    email.fixColors(items.flatMap(({ fixes }) => fixes));
    // Draws the fields with their new colors.
    select(target);
    fixed = {
      key,
      text: count > 1 ? `${all} texts are easy to read now.` : "This text is easy to read now.",
    };
    syncFields();
    onChange({ name: count > 1 ? "text colors change" : "text color change", target });
    const { root } = controls.get(key).readNote;
    // In a smaller box, a second click would hit the section buttons below it.
    root.style.minHeight = `${height}px`;
    // The button that was pressed is gone, so a keyboard user would lose their place.
    root.querySelector("[tabindex]")?.focus();
  };

  const actionButton = (action) =>
    sectionButtons.querySelector(`[data-section-action="${action}"]`);

  // Why a button is missing or does nothing, where people would wonder.
  const explainSection = () => {
    if (isListBlock(section)) {
      return "This is the whole section. To change one row of its list, click that row.";
    }
    return (
      isRow(section) &&
      !email.canChangeSection("remove", section) &&
      "The last row can't be removed. To remove the whole section, click its heading or total."
    );
  };

  const syncSection = () => {
    sectionControls.hidden = !section;
    // A removed section leaves nothing selected, so that is said above the whole email.
    hint.textContent = `${section ? "" : sectionMessage} ${canType.matches ? TYPE_HINT : HINT}`.trim();
    if (!section) return;

    const name = nameSection(section);
    sectionLabel.textContent = name;
    sectionButtons.setAttribute("aria-label", name);
    actionButton("duplicate").hidden = isListBlock(section);
    // A disabled button would drop the keyboard focus after the last move.
    Object.keys(SECTION_ACTIONS).forEach((action) =>
      actionButton(action).setAttribute(
        "aria-disabled",
        String(!email.canChangeSection(action, section)),
      ),
    );
    const note = sectionMessage || explainSection() || "";
    if (sectionNote.textContent !== note) sectionNote.textContent = note;
    sectionNote.hidden = !note;
  };

  // Where Tab goes on after a section is removed. The line beside it can be
  // gone too, and with it a place that Tab stopped at. The frame still shows the
  // email from before the removal.
  const findStopBeside = ({ ref }) => {
    const removed = findMarked(ref);
    // A new duplicate can be removed before it is in the email.
    if (!removed) return focusedRef;
    const stops = [...frameDocument.querySelectorAll('[tabindex="0"]')];
    const isLeft = ({ dataset }) => email.isPresent(dataset.editId);
    const last = stops.findLastIndex((stop) => removed.contains(stop));
    const stop = stops.slice(last + 1).find(isLeft) ?? stops.findLast(isLeft);
    return stop.dataset.editId;
  };

  const changeSection = (action, isKeyboard) => {
    const { name, done } = SECTION_ACTIONS[action];
    const noun = nameSection(section);
    const before = { name: `${name} ${noun.toLowerCase()}`, target };
    const nextTarget = email.changeSection(action, section, target);
    if (action === "remove") focusedRef = findStopBeside(section);
    needsReveal = true;
    select(nextTarget, `${noun} ${done}.`);
    onChange(before);
    // The buttons are gone, so a keyboard user would lose their place.
    if (action === "remove" && isKeyboard) undoButton.focus();
  };

  // Holding Enter would press the button again, or the one that gets the focus.
  [sectionControls, document.getElementById("rail-footer")].forEach((element) =>
    element.addEventListener("keydown", (event) => {
      if (event.repeat && isOpenKey(event)) event.preventDefault();
    }),
  );

  sectionButtons.addEventListener("click", (event) => {
    const button = event.target.closest("[data-section-action]");
    if (!button || button.getAttribute("aria-disabled") === "true") return;
    changeSection(button.dataset.sectionAction, event.detail === 0);
  });

  // done is what was done to the field, such as "bold" for some of its words.
  const reportEdit = ({ label, name: noun = label, key: fieldKey }, { name = "change", key, done } = {}) =>
    onChange({
      name: `${(done ?? noun).toLowerCase()} ${name}`,
      key,
      // The inbox preview can be edited whatever is selected.
      target: fieldKey === inboxPreviewKey ? undefined : target,
    });

  const setEdit = (field, value, { name: done, burst = "" } = {}) => {
    if (field.key === logoKey) email.setLogo(value);
    else email.setEdit(field, value);
    // A link that is typed over can come back with its address. One that a button took
    // off can't, because the next link can be on other words.
    if (field.kind === "rich" && done) {
      const marks = listMarks(value);
      selected.fields
        .filter(({ mark }) => mark !== undefined && !marks.includes(mark))
        .forEach(({ key }) => email.resetEdit(key));
    }
    reportEdit(field, { key: done ? undefined : field.key + burst, done });
    if (field.kind === "rich") syncFieldList();
    const { warning, note, readNote } = controls.get(field.key);
    const wasHidden = warning?.hidden;
    const wasReadable = readNote?.root.hidden;
    const before = note?.text.textContent;
    syncFields();
    if (note && note.text.textContent !== before) revealWarning(note.root);
    if (wasHidden) revealWarning(warning);
    if (wasReadable) revealWarning(readNote.root);
  };

  const renderField = (field) => {
    const inputId = idOf(field.key);
    const isRich = field.kind === "rich";
    const { head, text, reset } = createFieldHead({
      tag: isRich ? "span" : "label",
      label: field.label,
      onReset: ({ isKeyboard }) => {
        if (field.key === logoKey) email.resetLogos();
        else email.resetEdit(field.key);
        reportEdit(field, { name: "reset" });
        refresh();
        revealWarning(controls.get(field.key)?.warning);
        if (isKeyboard) document.getElementById(inputId)?.focus();
      },
    });
    const wrapper = document.createElement("div");
    wrapper.className = "field";
    wrapper.append(head);

    const onInput = (value, change) =>
      setEdit(
        field,
        field.key === inboxPreviewKey ? value.replace(/\s*\n\s*/g, " ") : value,
        change,
      );
    let input;
    let box = null;
    if (isRich) {
      text.id = `${inputId}-label`;
      box = createTextBox({
        field,
        id: inputId,
        labelId: text.id,
        onInput,
        onLink: (mark) => focusLink(selected.fields.find((other) => other.mark === mark).key),
      });
      ({ input } = box);
      text.addEventListener("click", () => input.focus());
      wrapper.append(box.root);
    } else if (field.kind === "color") {
      const color = createColorInput({ ...field, onInput });
      input = color.row.querySelector('input[type="text"]');
      wrapper.append(color.row, color.error);
    } else {
      input = createLineInput({ ...field, onInput });
      wrapper.append(input);
    }
    input.id = inputId;
    if (!isRich) text.htmlFor = inputId;

    let warning = null;
    if (field.kind === "url" || field.kind === "text" || isRich) {
      warning = document.createElement("p");
      warning.className = "customize-error";
      warning.hidden = true;
      warning.setAttribute("role", "status");
      wrapper.append(warning);
    }

    let fieldNote = null;
    if (field.note) {
      fieldNote = document.createElement("p");
      fieldNote.className = "field-note";
      fieldNote.setAttribute("role", "status");
      fieldNote.textContent = field.note;
      wrapper.append(fieldNote);
    }
    if (field.key !== inboxPreviewKey && email.isNameElsewhere(field.key)) {
      wrapper.append(createNameNote());
    }
    let note = null;
    if (isLinkProperty(parseKey(field.key).property)) {
      note = createLinkNote(field.key);
      wrapper.append(note.root);
    }
    let offer = null;
    if (parseKey(field.key).property === "src") {
      offer = renderLogoOffer(parseKey(field.key).ref);
      wrapper.append(offer.root);
    }
    let readNote = null;
    if ((field.kind === "color" && !field.key.endsWith(":background")) || offer) {
      readNote = createReadNote({ key: field.key, onFix: fixColors, onNext: () => openNextRead() });
      // What is wrong with a logo comes before the offer to use it in more places.
      if (offer) offer.root.before(readNote.root);
      else wrapper.append(readNote.root);
    }
    controls.set(field.key, {
      root: wrapper,
      label: text,
      input,
      box,
      source: field.source,
      reset,
      warning,
      note,
      fieldNote,
      offer,
      readNote,
    });
    return wrapper;
  };

  // A text has a field for each of its links and colors. When those change, the box
  // that someone types in has to stay where it is.
  const syncFieldList = () => {
    selected = email.describe(target);
    const keys = new Set(selected.fields.map(({ key }) => key));
    [...controls].forEach(([key, { root }]) => {
      if (key === inboxPreviewKey) return;
      if (keys.has(key)) return;
      root.remove();
      controls.delete(key);
    });
    let previous = null;
    selected.fields.forEach((field) => {
      const root = controls.get(field.key)?.root ?? renderField(field);
      const { label } = controls.get(field.key);
      if (label.textContent !== field.label) label.textContent = field.label;
      if (previous && root.previousElementSibling !== previous) previous.after(root);
      previous = root;
    });
  };

  const renderInboxPreview = () => {
    const field = email.describeInboxPreview();
    inboxPreviewKey = field?.key ?? null;
    inboxPreview.replaceChildren(...(field ? [renderField(field)] : []));
  };

  // Keeps the field that is there, because a brand color draws the settings again with
  // each letter.
  const renderLogo = () => {
    const [logo] = target === null ? email.findLogos().logos : [];
    const key = logo ? `${logo.ref}:src` : null;
    if (key && key === logoKey) {
      controls.get(key).input.value = showLink(logo.link ?? "");
      return;
    }
    controls.delete(logoKey);
    logoKey = key;
    emailLogo.replaceChildren();
    if (!key) return;
    const field = { key, kind: "url", label: "Logo", source: "", value: logo.link ?? "" };
    emailLogo.append(renderField(field));
    const control = controls.get(key);
    const { root, input, offer, readNote } = control;
    input.placeholder = "Paste your logo's link";
    const row = document.createElement("div");
    row.className = "logo-row";
    control.thumb = createLogoThumb();
    input.before(row);
    row.append(control.thumb.root, input);
    control.count = document.createElement("p");
    control.count.className = "field-note";
    control.notes = document.createElement("div");
    control.notes.className = "logo-notes";
    control.notes.append(control.count, readNote.root, offer.root);
    root.append(control.notes);
  };

  // The panel is about one thing at a time: the whole email, or what was clicked in it.
  const showView = () => {
    const isEmail = target === null;
    if (emailSettings.hidden === isEmail) scroller.scrollTop = 0;
    emailSettings.hidden = !isEmail;
    fieldList.hidden = isEmail;
    showEmailButton.hidden = isEmail;
    rail.classList.toggle("has-target", !isEmail);
    // Writing the same title again would make a screen reader repeat it.
    const label = isEmail ? "Editor" : (selected?.label ?? nameSection(section));
    if (title.textContent !== label) title.textContent = label;
  };

  const select = (ref, message = "") => {
    target = ref !== null && email.isPresent(ref) ? ref : null;
    selected = target && email.describe(target);
    section = target && email.findSection(target);
    // A few elements have nothing to edit.
    if (!selected && !section) target = null;
    sectionMessage = message;
    shownLink = null;
    fixed = null;
    controls.forEach((_, key) => {
      if (key !== inboxPreviewKey && key !== logoKey) controls.delete(key);
    });
    showView();
    renderLogo();
    fieldList.replaceChildren(...(selected?.fields ?? []).map(renderField));
    wantedLogo = null;
    mark("data-edit-section", section?.ref ?? null);
    mark("data-edit-selected", selected?.id ?? null);
    syncFields();
    syncSection();
  };

  // Shows the current values after an undo, a brand color or a company name
  // changed them.
  const refresh = (ref = target) => {
    renderInboxPreview();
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
    element.closest?.("[data-edit-id]")?.dataset.editId || null;

  const findHovered = (element) => {
    const ref = findRef(element);
    return ref && (email.describe(ref)?.id ?? null);
  };

  // Both lines stay when all is done, until the next click. They come back for what is left.
  const hideChecks = () => {
    linkCheck.hidden = true;
    readCheck.hidden = true;
  };

  const deselect = () => {
    if (!target) return;
    hideChecks();
    select(null);
  };
  showEmailButton.addEventListener("click", () => {
    deselect();
    // The button is gone, so a keyboard user would lose their place.
    title.focus();
  });
  // Removing a section by keyboard moves the focus to the Undo button.
  [head, fieldList, sectionControls, undoButton].forEach((element) =>
    element.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      focusEmail(selected?.id ?? focusedRef);
      deselect();
    }),
  );

  const openElement = (ref, { isKeyboard }) => {
    hideChecks();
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
    scroller.scrollTop = 0;
    if (!isKeyboard) {
      return revealWarning(fieldList.querySelector(".customize-error:not([hidden])"));
    }
    const field = fieldList.firstElementChild;
    if (!field) return;
    document.getElementById(idOf(selected.fields[0].key)).focus({ preventScroll: true });
    // Shows the whole field, or the start of one that is taller than the panel.
    field.scrollIntoView({ block: "nearest" });
  };

  // After a click on a text with the mouse, typing works right away: the caret is in the
  // box of that text, at the word that was clicked. A double-click or a drag selects
  // the same words there.
  const startTyping = (click, press) => {
    const field = selected?.fields.find(({ kind }) => kind === "rich");
    const element = field && findMarked(selected.id);
    if (!element) return;
    const text = toText(field.value);
    const end = { start: text.length, end: text.length };
    const { root, box } = controls.get(field.key);
    box.select(findClickedPlace(element, click, text, press) ?? end);
    root.scrollIntoView({ block: "nearest" });
  };

  const focusField = (key) => {
    const input = document.getElementById(idOf(key));
    input.focus({ preventScroll: true });
    // Pasting an address then replaces the "#".
    input.select();
    input.closest(".field").scrollIntoView({ block: "nearest" });
  };

  const focusLink = (key) => {
    shownLink = key;
    focusField(key);
  };

  const openNextLink = (after = shownLink ?? target) => {
    const [key] = email.findUnfinishedLinks(after);
    openElement(parseKey(key).ref, { isKeyboard: false });
    frameDocument
      ?.querySelector("[data-edit-selected]")
      ?.scrollIntoView({ block: "nearest" });
    focusLink(key);
  };
  nextLinkButton.addEventListener("click", () => openNextLink());

  const openNextRead = () => {
    const [{ ref, kind, key }] = readability.found;
    openElement(ref, { isKeyboard: false });
    frameDocument
      ?.querySelector("[data-edit-selected]")
      ?.scrollIntoView({ block: "nearest" });
    if (kind === "logo") return focusField(key);
    const { root, readNote } = controls.get(key);
    readNote.focus();
    root.scrollIntoView({ block: "nearest" });
  };
  nextReadButton.addEventListener("click", openNextRead);

  // Everything a click can pick becomes a Tab stop, in the order of the email.
  const addTabStops = (doc) => {
    doc.querySelectorAll("[data-edit-id]").forEach((node) => {
      const ref = node.dataset.editId;
      const element = email.describe(ref);
      if (element?.id !== ref) {
        // A link in a sentence opens with the sentence.
        if (node.tagName === "A") node.tabIndex = -1;
        return;
      }
      node.tabIndex = 0;
      node.setAttribute(
        "aria-description",
        `${element.label}, press Enter to edit`,
      );
    });
  };

  // Marks a new email the way the last one was marked.
  const showRedrawn = () => {
    mark("data-edit-section", section?.ref ?? null);
    mark("data-edit-selected", selected?.id ?? null);
    addTabStops(frameDocument);
    // Replacing the email drops the focus of the element that had it.
    if (focusedRef !== null && document.activeElement === frame) {
      findMarked(focusedRef)?.focus({
        preventScroll: true,
        focusVisible: hasRing || undefined,
      });
    }
  };

  return {
    deselect,
    refresh,
    // Shows the warning or the offer that comes up once a new picture was tried.
    showPictureResult: () => {
      const hidden = [...controls.values()]
        .flatMap(({ warning, offer, readNote }) => [warning, readNote?.root, offer?.root])
        .filter((element) => element?.hidden);
      syncFields();
      hidden.forEach(revealWarning);
    },
    // Selects what the undone change was made to. Without an element, it was made to the
    // whole email.
    showUndone: (ref = null) => {
      needsReveal = true;
      readCheck.hidden = true;
      refresh(ref);
      syncFields({ isUndo: true });
      if (focusedRef !== null && !email.isPresent(focusedRef)) {
        focusedRef = target;
      }
    },
    // Runs once the email has its new height, or there may be nowhere to scroll.
    revealSection: () => {
      if (!needsReveal) return;
      needsReveal = false;
      frameDocument
        ?.querySelector("[data-edit-section]")
        ?.scrollIntoView({ block: "nearest" });
    },
    showRedrawn,
    // Runs once for a document, which stays when the email in it is redrawn.
    attach: (doc) => {
      frameDocument = doc;
      const sheet = new doc.defaultView.CSSStyleSheet();
      sheet.replaceSync(HIGHLIGHT_CSS);
      doc.adoptedStyleSheets = [sheet];

      // A tap must not start the typing, or the keyboard of a phone would come up over
      // the email with every tap.
      let pointer = null;
      let press = null;
      doc.addEventListener("pointerdown", (event) => {
        pointer = event.pointerType;
        press = readPress(doc, event);
      });
      doc.addEventListener("click", (event) => {
        // The email's own links would replace the preview.
        event.preventDefault();
        onSelect();
        const ref = findRef(event.target);
        if (!ref) return;
        // A screen reader clicks without a mouse, which leaves the detail at 0.
        const isKeyboard = event.detail === 0;
        openElement(ref, { isKeyboard });
        if (!isKeyboard && pointer === "mouse") startTyping(event, press);
      });
      doc.addEventListener("keydown", (event) => {
        if (event.key === "Escape") deselect();
        // Another key, such as Escape, cancels a press that is still held.
        pressed = isOpenKey(event) ? findRef(event.target) : null;
        // Enter would also click a link, and Space would scroll the page.
        if (isOpenKey(event)) event.preventDefault();
      });
      // Opening on the key press would let a held key repeat into the field.
      doc.addEventListener("keyup", (event) => {
        if (!isOpenKey(event)) return;
        const ref = findRef(event.target);
        const isPressed = ref !== null && ref === pressed;
        pressed = null;
        if (!isPressed) return;
        onSelect();
        openElement(ref, { isKeyboard: true });
      });
      doc.addEventListener("focusin", (event) => {
        focusedRef = event.target.dataset.editId ?? null;
        hasRing = event.target.matches(":focus-visible");
        event.target.toggleAttribute("data-edit-inset", isRingClipped(event.target));
      });
      doc.addEventListener("mouseover", (event) =>
        mark("data-edit-hover", findHovered(event.target)),
      );
      doc.addEventListener("mouseleave", () => mark("data-edit-hover", null));
      showRedrawn();
    },
  };
};
