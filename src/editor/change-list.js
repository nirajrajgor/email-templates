// The list of everything that people changed in the email, where each change can be taken
// back on its own. It opens over the panel, above the button for it.

import { createButton, createElement } from "./offer-box.js";

const ACTIONS = { removed: "Bring back", copied: "Remove copy", moved: "Move back" };
const DONE = {
  removed: "Back in the email",
  copied: "Copy removed",
  moved: "Moved back",
  edited: "Back to the original",
};
const describeDone = ({ id, kind }) => (id === "brand" ? "Taken out of this email" : DONE[kind]);

export const describeCount = (count) =>
  count ? `${count} ${count === 1 ? "change" : "changes"}` : "No changes";

// onReset gets a change of listChanges.
export const initChangeList = ({ email, onReset }) => {
  const container = document.getElementById("change-list");
  const list = document.getElementById("change-rows");
  const resetAll = document.getElementById("reset-all");
  const title = document.getElementById("change-title");
  const opener = document.getElementById("show-changes");
  // A change that was taken back stays in its place until the list closes. Otherwise the
  // next one would move up, and a second click would take that back too.
  let rows = [];
  let shown = null;

  const createRow = ({ change, isDone }, index) => {
    const { id, kind, label, words, detail, before, color } = change;
    const row = createElement("li", isDone ? "change is-done" : "change");
    row.classList.toggle("is-moved", kind === "moved");
    row.dataset.changeId = id;
    const text = createElement("div", "change-text");
    text.id = `change-${index}`;
    text.tabIndex = -1;
    // People look for the words that they changed, and most labels are the same.
    const title = (isDone && before) || words || label;
    const name = createElement("span", "change-name", title);
    name.title = title;
    // With the same words, something else about the text is different, such as a bold word.
    const isReworded = Boolean(words && before) && words !== before;
    const about = isReworded ? `Was: ${before}` : words ? label : detail;
    const details = createElement("span", "change-detail", isDone ? describeDone(change) : about);
    if (!isDone) details.title = about;
    if (color && !isDone) {
      const dot = createElement("i", "color-dot");
      dot.style.background = color.to;
      details.prepend(dot);
    }
    text.append(name, " ", details);
    row.append(text);
    if (!isDone) {
      const button = createButton("text-button", ACTIONS[kind] ?? "Take back", () => onReset(change));
      button.setAttribute("aria-describedby", text.id);
      row.append(button);
    }
    return row;
  };

  const render = () => {
    const focusedId = document.activeElement?.closest("[data-change-id]")?.dataset.changeId;
    list.replaceChildren(...rows.map(createRow));
    // The button that was pressed is gone, so a keyboard user would lose their place.
    const row = [...list.children].find(({ dataset }) => dataset.changeId === focusedId);
    (row?.querySelector("button") ?? row?.firstElementChild)?.focus({ preventScroll: true });
  };

  // Puts the changes that are there now in the rows, and marks the others as taken back.
  const update = () => {
    const changes = email.listChanges();
    const next = rows.map(({ change }) => {
      const current = changes.find(({ id }) => id === change.id);
      return { change: current ?? change, isDone: !current };
    });
    changes.forEach(({ id }, index) => {
      if (next.some(({ change }) => change.id === id)) return;
      const before = changes[index - 1]?.id;
      const at = next.findIndex(({ change }) => change.id === before) + 1;
      next.splice(at, 0, { change: changes[index], isDone: false });
    });
    rows = next;
  };

  const sync = () => {
    if (container.hidden) return;
    update();
    resetAll.hidden = !email.countChanges();
    const next = JSON.stringify(rows.map(({ change, isDone }) => [change.id, change.label, change.words, change.detail, change.before, isDone]));
    if (next === shown) return;
    shown = next;
    render();
  };

  const setOpen = (isOpen) => {
    if (container.hidden === !isOpen) return;
    // The button that is pressed to close it would drop the keyboard focus.
    const hadFocus = container.contains(document.activeElement);
    container.hidden = !isOpen;
    opener.setAttribute("aria-expanded", String(isOpen));
    rows = [];
    shown = null;
    if (isOpen) container.scrollTop = 0;
    else if (hadFocus) (opener.hidden ? document.getElementById("next-step") : opener).focus();
    sync();
  };
  const close = () => setOpen(false);

  document.getElementById("close-changes").addEventListener("click", close);
  container.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });

  return {
    // Call this after each change.
    sync,
    isOpen: () => !container.hidden,
    toggle: ({ isKeyboard }) => {
      setOpen(container.hidden);
      if (isKeyboard && !container.hidden) title.focus();
    },
    close,
  };
};
