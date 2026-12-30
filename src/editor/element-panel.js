// The side panel, where people edit what they opened in the email or the section around
// it. In a list, the section is the row or the card. What happens in the email itself is in
// email-view.js.

import { afterPress } from "./after-press.js";
import { describeCount } from "./change-list.js";
import { createColorInput, createFieldHead } from "./customizer.js";
import { getMissingScheme, isLinkProperty, isLocalFile, isSvgLink } from "../email/email-edits.js";
import { getInner, isBlock, isCard, isRow, parseKey } from "../email/email-sections.js";
import { isOpenKey } from "./email-view.js";
import { createLogoOffer } from "./logo-offer.js";
import { createLogoThumb } from "./logo-thumb.js";
import { createLostNote } from "./lost-note.js";
import { countHardToRead, createReadNote } from "./read-note.js";
import { findLostPlaceholder } from "../email/placeholders.js";
import { listMarks, toText } from "../email/rich-text.js";
import { createTextBox } from "./text-box.js";

// With a mouse, a click on a text is enough to type. A tap is not, see startTyping.
const hasMouse = window.matchMedia("(pointer: fine)");
const describeStart = () =>
  hasMouse.matches
    ? "Click anything in the email to edit it."
    : "Tap anything in the email to edit it here.";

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

// A web address in a text.
const ADDRESS_RE = /(?:https?:\/\/|www\.)\S|\w\.[a-z]{2,}\/\S/i;

const SECTION_ACTIONS = {
  up: { name: "move", done: "moved up" },
  down: { name: "move", done: "moved down" },
  duplicate: { name: "duplicate", done: "duplicated" },
  remove: { name: "remove", done: "removed" },
};
// What a section is made of, by the name of one.
const PART_NAMES = { Row: "row", Card: "card", Section: "part" };
// Cards are beside each other.
const CARD_MOVES = { up: "moved left", down: "moved right" };

const nameSection = (section) => {
  if (isCard(section)) return "Card";
  return isRow(section) ? "Row" : "Section";
};

const idOf = (key) => `field-${key.replace(":", "-")}`;

export const initElementPanel = ({
  email,
  view,
  changeList,
  onChange,
  onView,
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

  // target is what was clicked. The selected element can be one behind it, such
  // as the card, while the section is still the one around the target.
  let target = null;
  let selected = null;
  let section = null;
  // Whether the list of changes shows. Nothing is selected then.
  let isListOpen = false;
  // What was just done to a section, until something else is selected.
  let sectionMessage = "";
  let inboxPreviewKey = null;
  // The key of the logo in the email settings, while those show. It is also the key of the
  // field that a click on that logo opens, and there is only one of the two at a time.
  let logoKey = null;
  // The link that "Next link" goes on from, when that is not the selected element.
  let shownLink = null;
  // Whether "Show text" or "Show logo" opened the selected element.
  let isShownRead = false;
  // What checkReadability found.
  let readability = { found: [], unchecked: [] };
  // The color that was just fixed, and what to say about it, until something else is
  // selected.
  let fixed = null;
  // The key of the field that just got its placeholder back, and what to say about it.
  let restored = null;
  const controls = new Map();
  // The pictures that each logo had, by its ref, to find others that still have one.
  const pastLogos = new Map();
  // The logo that people were just asked for another version for.
  let wantedLogo = null;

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
    // The two should not match when it is the other one that lost its placeholder.
    if (findLostPlaceholder(controls.get(key).source, other)) {
      const press = hasMouse.matches ? "Click" : "Tap";
      return isLink
        ? `The text that shows this link lost it. ${press} that text to put it back.`
        : `The button lost this link. ${press} the button to put it back.`;
    }
    if (!isLink && !other) return "The button has no link.";
    // Either one can be the outdated one, so this does not say which to change.
    return isLink
      ? `The email also shows this link as text, and there it is ${other}. Both should match.`
      : `The button's link is ${other}. Both should match.`;
  };

  // The button of a line about what is left to do, which covers the whole line. key is what
  // the button would open.
  const syncNext = (button, { noun, isAtOne, key }) => {
    button.closest(".check").classList.toggle("is-done", key === undefined);
    // It keeps its space, so nothing moves when the only one left is the one that is open.
    button.style.visibility = key === undefined || isShown(key) ? "hidden" : "";
    const text = `${isAtOne ? "Next" : "Show"} ${noun}`;
    const label = button.querySelector("span");
    if (label.textContent !== text) label.textContent = text;
    button.title = text;
  };

  // A text can have more links, and only one of them was opened.
  const findOpenLink = () => {
    if (shownLink) return shownLink;
    const links = (selected?.fields ?? []).filter(({ key }) =>
      isLinkProperty(parseKey(key).property),
    );
    return links.length === 1 && links[0].mark === undefined ? links[0].key : null;
  };
  const isShown = (key) =>
    isLinkProperty(parseKey(key).property)
      ? key === findOpenLink()
      : Boolean(selected?.fields.some((field) => field.key === key));

  const syncLinkCheck = (unfinished) => {
    const count = unfinished.length;
    // The line stays when the last link is done, or the field and the buttons below
    // would jump away from under the pointer. The next click in the email hides it.
    if (count) linkCheck.hidden = false;
    syncNext(nextLinkButton, {
      noun: "link",
      isAtOne: findOpenLink() !== null,
      key: unfinished[0],
    });
    const need = count === 1 ? "link needs" : "links need";
    const text = count ? `${count} ${need} an address` : "All links have an address";
    if (linkCount.textContent !== text) linkCount.textContent = text;
  };

  const syncReadCheck = () => {
    const { found, unchecked } = readability;
    if (found.length) readCheck.hidden = false;
    // Nothing is left to say about an email that is back to how it was.
    else if (!email.countChanges()) readCheck.hidden = true;
    syncNext(nextReadButton, {
      noun: found[0]?.kind ?? "text",
      isAtOne: isShownRead || [...found, fixed].some((item) => item && isShown(item.key)),
      key: found[0]?.key,
    });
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

  // What the field lost, if anything. A text that writes out the link of the button can say
  // something else, but not show another link.
  const syncLostNote = ({ lostNote, source }, key, mismatches) => {
    const value = email.getEdit(key);
    const found = value === undefined ? null : findLostPlaceholder(source, value);
    const isLink = isLinkProperty(parseKey(key).property);
    const isOther = mismatches.has(key) || ADDRESS_RE.test(toText(value ?? ""));
    const lost = found?.kind === "link" && !isLink && !isOther ? null : found;
    lostNote.sync({ lost, text: restored?.key === key ? restored.text : "" });
    return lost;
  };

  const syncLinkNote = ({ note, warning }, key, unfinished, isLost) => {
    const count = unfinished.length;
    const isUnfinished = unfinished.includes(key);
    const hasNext = unfinished.some((other) => other !== key);
    // A warning already says what is wrong with the link.
    const needsHint = isUnfinished && warning.hidden && !isLost;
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
    const unfinished = email.findUnfinishedLinks(shownLink ?? target);
    readability = email.checkReadability(getLogoPicture, target);
    syncLinkCheck(unfinished);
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
      // The box about a lost placeholder already says what is wrong.
      const isLost = Boolean(control.lostNote && syncLostNote(control, key, mismatches));
      const message = isLost ? "" : getWarning(key, mismatches);
      // Writing the same text again would make a screen reader repeat it.
      if (warning.textContent !== message) warning.textContent = message;
      warning.hidden = !message;
      if (note) syncLinkNote(control, key, unfinished, isLost);
    });
    if (!logoKey) return;
    syncLogo();
    syncLogoNotes();
  };
  brandColors.addEventListener("focusout", ({ relatedTarget }) => {
    if (!brandColors.contains(relatedTarget)) setTimeout(syncFields);
  });

  // On a phone the section buttons are hidden while someone types, and come back when they
  // press something else. Everything above moves up then, so that has to wait.
  fieldList.addEventListener("focusout", ({ target: left }) => {
    if (!left.closest('.text-box, .read-note, input[type="text"], textarea')) return;
    scroller.classList.add("is-leaving-text");
    afterPress(() => {
      scroller.classList.remove("is-leaving-text");
      // The section buttons can cover the box now.
      if (fieldList.contains(document.activeElement)) return;
      revealWarning(fieldList.querySelector(".lost-note.is-warning:not([hidden])"));
    });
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
    button.textContent = "Next link";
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
        view.point(other);
      },
      onAddVersion: (other, version) => {
        wantedLogo = { ref: other, version };
        openElement(other, { isKeyboard: false });
        view.scrollTo(other);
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

  const restorePlaceholder = (field) => {
    const { kind } = findLostPlaceholder(field.source, email.getEdit(field.key));
    const { lostNote } = controls.get(field.key);
    const { height } = lostNote.root.getBoundingClientRect();
    email.resetEdit(field.key);
    reportEdit(field, { name: "reset" });
    refresh();
    restored = { key: field.key, text: `The real ${kind} is back here.` };
    syncFields();
    const { root: box } = controls.get(field.key).lostNote;
    // In a smaller box, a second click would hit what is below it.
    box.style.minHeight = `${height}px`;
    // The button that was pressed is gone, so a keyboard user would lose their place.
    box.querySelector("[tabindex]")?.focus();
  };

  const actionButton = (action) =>
    sectionButtons.querySelector(`[data-section-action="${action}"]`);
  const removeButton = actionButton("remove");

  // Someone who is about to remove a section sees all of it in red first. A finger does
  // not hover, and nothing would take the red away again.
  let isPointed = false;
  const syncRemoval = () => {
    const isAimed = isPointed || removeButton.matches(":focus-visible");
    const canRemove = section && email.canChangeSection("remove", section);
    view.markRemoval(isAimed && canRemove ? section.ref : null);
  };
  removeButton.addEventListener("pointerenter", ({ pointerType }) => {
    isPointed = pointerType !== "touch";
    syncRemoval();
  });
  removeButton.addEventListener("pointerleave", () => {
    isPointed = false;
    syncRemoval();
  });
  removeButton.addEventListener("focus", syncRemoval);
  removeButton.addEventListener("blur", syncRemoval);

  // Why a button is missing or does nothing, where people would wonder.
  const explainSection = () => {
    const press = hasMouse.matches ? "click" : "tap";
    if (isBlock(section)) {
      const part = PART_NAMES[nameSection(getInner(section))];
      const list = part === "row" ? " of its list" : part === "part" ? " of it" : "";
      return `This is the whole section. To change one ${part}${list}, ${press} that ${part}.`;
    }
    if (nameSection(section) === "Section" || email.canChangeSection("remove", section)) return "";
    const [item, around] = isCard(section) ? ["card", "heading"] : ["row", "heading or total"];
    return `The only ${item} left can't be removed. To remove the whole section, ${press} its ${around}.`;
  };

  const syncSection = () => {
    sectionControls.hidden = !section;
    // A button that hides under the pointer gets no event for that.
    if (!section) isPointed = false;
    // A removed section leaves nothing selected, so that is said above the whole email.
    hint.textContent = `${section ? "" : sectionMessage} ${describeStart()}`.trim();
    if (!section) return;

    const name = nameSection(section);
    sectionLabel.textContent = name;
    sectionButtons.setAttribute("aria-label", name);
    removeButton.textContent = `Remove ${name.toLowerCase()}`;
    actionButton("duplicate").hidden = isBlock(section);
    sectionButtons.classList.toggle("is-sideways", isCard(section));
    ["up", "down"].forEach((action) => {
      const button = actionButton(action);
      const { done } = SECTION_ACTIONS[action];
      const label = (isCard(section) ? CARD_MOVES[action] : done).replace("moved", "Move");
      button.setAttribute("aria-label", label);
      button.title = label;
      button.querySelector("span").textContent = label;
    });
    // A disabled button would drop the keyboard focus after the last move.
    Object.keys(SECTION_ACTIONS).forEach((action) =>
      actionButton(action).setAttribute(
        "aria-disabled",
        String(!email.canChangeSection(action, section)),
      ),
    );
    const note = sectionMessage || explainSection();
    if (sectionNote.textContent !== note) sectionNote.textContent = note;
    sectionNote.hidden = !note;
  };

  const changeSection = (action, isKeyboard) => {
    const { name, done: usual } = SECTION_ACTIONS[action];
    const done = (isCard(section) && CARD_MOVES[action]) || usual;
    const noun = nameSection(section);
    const before = { name: `${name} ${noun.toLowerCase()}`, target };
    const nextTarget = email.changeSection(action, section, target);
    if (action === "remove") view.leave(section.ref);
    view.revealSoon();
    select(nextTarget, `${noun} ${done}.`);
    onChange(before);
    // The buttons are gone, so a keyboard user would lose their place.
    if (action === "remove" && isKeyboard) undoButton.focus();
  };

  // Holding Enter would press the button again, or the one that gets the focus.
  const footer = document.getElementById("rail-footer");
  const changeSummary = document.getElementById("change-summary");
  [sectionControls, footer, changeSummary].forEach((element) =>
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
      name: done === "remove link" ? done : `${(done ?? noun).toLowerCase()} ${name}`,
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
    const { warning, note, readNote, lostNote } = controls.get(field.key);
    const wasHidden = warning?.hidden;
    const wasReadable = readNote?.root.hidden;
    const wasKept = lostNote?.root.hidden;
    const before = note?.text.textContent;
    syncFields();
    if (note && note.text.textContent !== before) revealWarning(note.root);
    if (wasHidden) revealWarning(warning);
    if (wasReadable) revealWarning(readNote.root);
    if (wasKept) revealWarning(lostNote.root);
  };

  // The words of a link stay in the text above it, without the link.
  const createRemoveLink = ({ mark }, labelId) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "text-button";
    button.textContent = "Remove link";
    button.setAttribute("aria-describedby", labelId);
    button.addEventListener("click", ({ detail }) => {
      const { box } = controls.get(selected.fields.find(({ kind }) => kind === "rich").key);
      shownLink = null;
      box.removeLink(mark);
      // The button is gone, so a keyboard user would lose their place.
      if (detail === 0) box.input.focus();
    });
    return button;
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
    wrapper.className = field.kind === "color" ? "field is-color" : "field";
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
        onSelect: (place) =>
          view.showTyping(place && hasMouse.matches ? { ref: selected.id, ...place } : null),
        findLinePlace: (...place) => view.findLinePlace(selected.id, ...place),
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
    if (field.mark !== undefined) {
      text.id = `${inputId}-label`;
      head.append(createRemoveLink(field, text.id));
    }

    let warning = null;
    if (field.kind === "url" || field.kind === "text" || isRich) {
      warning = document.createElement("p");
      warning.className = "customize-error";
      warning.hidden = true;
      warning.setAttribute("role", "status");
      wrapper.append(warning);
    }

    let lostNote = null;
    if (isRich || isLinkProperty(parseKey(field.key).property)) {
      lostNote = createLostNote({ onRestore: () => restorePlaceholder(field) });
      wrapper.append(lostNote.root);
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
      lostNote,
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

  // The panel is about one thing at a time: the whole email, what was clicked in it, or the
  // list of changes.
  const showView = () => {
    const isEmail = target === null;
    const isStart = isEmail && !isListOpen;
    if (emailSettings.hidden === isStart) scroller.scrollTop = 0;
    emailSettings.hidden = !isStart;
    fieldList.hidden = isEmail;
    changeList.sync({ isOpen: isListOpen });
    showEmailButton.hidden = isStart;
    rail.classList.toggle("has-target", !isStart);
    rail.classList.toggle("has-list", isListOpen);
    // Writing the same title again would make a screen reader repeat it.
    const name = isEmail ? "Editor" : (selected?.label ?? nameSection(section));
    const label = isListOpen ? describeCount(email.countChanges()) : name;
    if (title.textContent !== label) title.textContent = label;
    onView();
  };

  const select = (ref, message = "") => {
    target = ref !== null && email.isPresent(ref) ? ref : null;
    selected = target && email.describe(target);
    section = target && email.findSection(target);
    // A few elements have nothing to edit.
    if (!selected && !section) target = null;
    if (target !== null) isListOpen = false;
    sectionMessage = message;
    shownLink = null;
    isShownRead = false;
    fixed = null;
    restored = null;
    controls.forEach((_, key) => {
      if (key !== inboxPreviewKey && key !== logoKey) controls.delete(key);
    });
    showView();
    renderLogo();
    fieldList.replaceChildren(...(selected?.fields ?? []).map(renderField));
    wantedLogo = null;
    view.outline({ section: section?.ref ?? null, selected: selected?.id ?? null });
    // The box that had the caret is gone.
    view.showTyping(null);
    syncFields();
    syncSection();
    syncRemoval();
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

  // Both lines stay when all is done, until the next click. They come back for what is left.
  const hideChecks = () => {
    linkCheck.hidden = true;
    readCheck.hidden = true;
  };

  const deselect = () => {
    if (!target && !isListOpen) return;
    isListOpen = false;
    hideChecks();
    select(null);
  };
  const openChanges = ({ isKeyboard }) => {
    isListOpen = true;
    hideChecks();
    select(null);
    setOpen(true);
    scroller.scrollTop = 0;
    // The button is gone, so a keyboard user would lose their place.
    if (isKeyboard) title.focus();
  };
  showEmailButton.addEventListener("click", () => {
    deselect();
    // The button is gone, so a keyboard user would lose their place.
    title.focus();
  });
  // Removing a section by keyboard moves the focus to the Undo button.
  [head, fieldList, document.getElementById("change-list"), sectionControls, undoButton].forEach((element) =>
    element.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (isListOpen) {
        deselect();
        // The button that opened it is back, unless there is nothing left to list.
        const opener = document.getElementById("show-changes");
        (opener.offsetParent && email.countChanges() ? opener : title).focus();
        return;
      }
      setOpen(false);
      view.focus(selected?.id);
      deselect();
    }),
  );

  const openElement = (ref, { isKeyboard, findPlace }) => {
    hideChecks();
    select(ref);
    if (!target) return;
    const wasHidden = !scroller.offsetHeight;
    setOpen(true);
    // The panel has just covered the lower part of the email.
    if (wasHidden) view.scrollTo(selected?.id);
    scroller.scrollTop = 0;
    if (!isKeyboard) {
      revealWarning(
        fieldList.querySelector(".customize-error:not([hidden]), .lost-note:not([hidden])"),
      );
      if (findPlace) startTyping(findPlace);
      return;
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
  const startTyping = (findPlace) => {
    const field = selected?.fields.find(({ kind }) => kind === "rich");
    if (!field) return;
    const text = toText(field.value);
    const end = { start: text.length, end: text.length };
    const { root, box } = controls.get(field.key);
    box.select(findPlace(selected.id, text) ?? end);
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
    syncFields();
    focusField(key);
  };

  const openNextLink = (after = shownLink ?? target) => {
    const [key] = email.findUnfinishedLinks(after);
    openElement(parseKey(key).ref, { isKeyboard: false });
    view.scrollTo(selected?.id);
    focusLink(key);
  };

  // A warning can come up right where someone just pressed something else, and a second
  // press in the same place must not open it.
  const STRAY_TIME = 500;
  const STRAY_DISTANCE = 24;
  const checks = document.getElementById("checks");
  let pressedElsewhere = null;
  document.addEventListener(
    "click",
    (event) => {
      if (event.detail && !checks.contains(event.target)) pressedElsewhere = event;
    },
    true,
  );
  const isStray = ({ detail, timeStamp, clientX, clientY }) =>
    detail > 0 &&
    pressedElsewhere !== null &&
    timeStamp - pressedElsewhere.timeStamp < STRAY_TIME &&
    Math.hypot(clientX - pressedElsewhere.clientX, clientY - pressedElsewhere.clientY) <
      STRAY_DISTANCE;
  const onCheck = (button, open) =>
    button.addEventListener("click", (event) => {
      if (!isStray(event)) open();
    });
  onCheck(nextLinkButton, () => openNextLink());

  const openNextRead = () => {
    const [{ ref, kind, key }] = readability.found;
    openElement(ref, { isKeyboard: false });
    view.scrollTo(selected?.id);
    isShownRead = true;
    syncFields();
    if (kind === "logo") return focusField(key);
    const { root, readNote } = controls.get(key);
    readNote.focus();
    root.scrollIntoView({ block: "nearest" });
  };
  onCheck(nextReadButton, openNextRead);

  return {
    open: openElement,
    openChanges,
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
      // The list stays open, so that people see what came back in it.
      view.revealSoon(isListOpen && ref !== null && email.isPresent(ref) ? ref : null);
      readCheck.hidden = true;
      refresh(isListOpen ? null : ref);
      syncFields({ isUndo: true });
      view.keepFocus(target);
    },
  };
};
