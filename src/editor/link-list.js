// The step with every link that has no address yet, so that nobody has to look for them in
// the email. A link stays in the list once it has one.

import { afterPress } from "./after-press.js";
import { getMissingScheme, isUnfinishedLink } from "../email/email-edits.js";
import { parseKey } from "../email/email-sections.js";
import { createElement } from "./offer-box.js";

const idOf = (key) => `link-${key.replace(":", "-")}`;
// "#" says nothing to most people.
const toShown = (link) => (link.trim() === "#" ? "" : link);

// Nobody copied these from the address bar.
const isWords = (link) => /\s/.test(link.trim()) && getMissingScheme(link) !== null;

// - getWarning takes the key of a link and its address in the file, and says what is wrong with it, if anything.
// - onChange gets what createHistory takes.
export const initLinkList = ({ email, view, getWarning, onChange }) => {
  const container = document.getElementById("link-rows");
  const note = document.getElementById("links-note");
  let rows = [];

  const setLink = (key, value, name = "link change") => {
    const { field } = email.listLinks().find((link) => link.key === key);
    // An empty field is a link that is still to do.
    email.setEdit(field, value.trim() ? value : field.source);
    onChange({ name, key, target: parseKey(key).ref });
  };

  // The outline in the email shows which link it is, since several can have the same words.
  const outlineFocused = () => {
    const row = rows.find(({ input }) => input === document.activeElement);
    if (row) view.outline({ section: null, selected: parseKey(row.key).ref });
    return row;
  };

  const createRow = ({ key }) => {
    const root = createElement("div", "field link-row");
    const label = createElement("label", "field-label");
    const input = createElement("input", "");
    input.type = "text";
    input.id = idOf(key);
    input.inputMode = "url";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = "Paste the address";
    label.htmlFor = input.id;
    const warning = createElement("p", "customize-error");
    warning.id = `${input.id}-warning`;
    warning.setAttribute("role", "status");
    warning.hidden = true;
    input.setAttribute("aria-describedby", warning.id);
    root.append(label, input, warning);

    input.addEventListener("input", () => setLink(key, input.value));
    input.addEventListener("focus", () => {
      view.scrollTo(outlineFocused() && parseKey(key).ref);
    });
    input.addEventListener("blur", () => {
      view.outline({ section: null, selected: null });
      // What is wrong with it was not said while they typed.
      afterPress(sync);
    });
    // Most people leave out the start of an address.
    input.addEventListener("change", () => {
      const link = input.value.trim();
      const scheme = link && !isWords(link) && getMissingScheme(link);
      if (!scheme || isUnfinishedLink(scheme + input.value.trim())) return;
      input.value = scheme + input.value.trim();
      setLink(key, input.value);
    });
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      // The button that gets the focus would take the same press.
      event.preventDefault();
      if (event.repeat) return;
      const next = rows[rows.findIndex((row) => row.key === key) + 1];
      (next?.input ?? document.getElementById("next-step")).focus();
    });
    return { key, root, label, input, warning };
  };

  // Call this after each change. isTyped is whether it was made here. That field shows it
  // already, and may be half typed.
  const sync = ({ isTyped = false } = {}) => {
    // Opening the step draws the list.
    if (container.closest("[hidden]")) return;
    const links = email.listLinks();
    const isSame = links.length === rows.length && links.every(({ key }, i) => key === rows[i].key);
    if (!isSame) {
      const focusedKey = rows.find(({ input }) => input === document.activeElement)?.key;
      rows = links.map((link) => rows.find(({ key }) => key === link.key) ?? createRow(link));
      container.replaceChildren(...rows.map(({ root }) => root));
      rows.find(({ key }) => key === focusedKey)?.input.focus();
    }
    links.forEach(({ key, field, link, words }, index) => {
      const { label, input, warning } = rows[index];
      const name = words || "Picture without a description";
      if (label.textContent !== name) label.textContent = name;
      label.title = name;
      const isBusy = isTyped && input === document.activeElement;
      if (!isBusy && input.value !== toShown(link)) input.value = toShown(link);
      let text = "";
      if (!isBusy && isWords(link)) text = "This isn't a web address.";
      else if (!isBusy && toShown(link).trim()) text = getWarning(key, field.source);
      if (warning.textContent !== text) warning.textContent = text;
      warning.hidden = !text;
    });
    note.textContent = links.some(({ isUnfinished }) => isUnfinished)
      ? "Leave a link empty if your email tool fills it in, such as the one to unsubscribe."
      : "Every link has an address.";
    outlineFocused();
  };

  return {
    sync,
    focusFirst: () => {
      const first = email.listLinks().findIndex(({ isUnfinished }) => isUnfinished);
      rows[Math.max(first, 0)]?.input.focus({ preventScroll: true });
    },
  };
};
