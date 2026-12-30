// The list in the panel that leads from the brand to the finished HTML. One step is open at
// a time. They can be opened in any order, and the blue button at the bottom always goes to
// the next one. In the last step the button for the file takes its place.

import { watchPresses } from "./stray-press.js";

// - onOpen runs when someone opens a step from the list.
// - onShow runs when the page opened one, for something that was clicked or undone.
export const initSteps = ({ onOpen, onShow }) => {
  const scroller = document.getElementById("rail-body");
  const nextButton = document.getElementById("next-step");
  const downloadLink = document.getElementById("download-link");
  const steps = [...document.querySelectorAll("[data-step]")].map((root) => ({
    id: root.dataset.step,
    root,
    head: root.querySelector(".step-head"),
    body: root.querySelector(".step-body"),
    name: root.querySelector(".step-name").textContent,
    done: root.querySelector(".step-done"),
    status: root.querySelector(".step-status"),
  }));
  let openId = null;

  const findNext = () => {
    const index = steps.findIndex(({ id }) => id === openId);
    return steps.slice(index + 1).find(({ root }) => !root.hidden) ?? null;
  };

  const syncNext = () => {
    const next = findNext();
    nextButton.hidden = !next;
    downloadLink.hidden = Boolean(next);
    if (next) nextButton.textContent = `Next: ${next.name}`;
  };

  // The name of the step has to stay in view, also when the step is taller than the panel.
  const reveal = ({ root }) => {
    const top = root.offsetTop;
    const bottom = top + root.offsetHeight;
    const isInView =
      top >= scroller.scrollTop && bottom <= scroller.scrollTop + scroller.clientHeight;
    if (!isInView) scroller.scrollTop = Math.min(top, bottom - scroller.clientHeight);
  };

  const setOpen = (id) => {
    openId = id;
    steps.forEach(({ id: other, root, head, body }) => {
      const isOpen = other === id;
      root.classList.toggle("is-open", isOpen);
      head.setAttribute("aria-expanded", String(isOpen));
      body.hidden = !isOpen;
    });
    syncNext();
    reveal(steps.find((step) => step.id === id));
  };

  const show = (id) => {
    if (id === openId) return;
    setOpen(id);
    onShow();
  };

  const open = (id, { isKeyboard = false } = {}) => {
    const from = openId;
    if (id !== from) setOpen(id);
    onOpen(id, from);
    const step = steps.find((other) => other.id === id);
    reveal(step);
    // The next Tab then goes into the step.
    if (isKeyboard) step.head.focus({ preventScroll: true });
  };

  // The two buttons have the same place, so a double-click must not press both. On a phone
  // the bar that opens the panel was there too.
  const isStray = watchPresses();
  // After the first click another step can be under the pointer.
  steps.forEach(({ id, head }) =>
    head.addEventListener("click", (event) => {
      if (!isStray(event)) open(id);
    }),
  );
  nextButton.addEventListener("click", (event) => {
    if (isStray(event)) return;
    open(findNext().id, { isKeyboard: event.detail === 0 });
  });
  downloadLink.addEventListener("click", (event) => {
    if (!isStray(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  });

  return {
    current: () => openId,
    show,
    open,
    // Takes what there is to say about each step by its id: { isDone, text, color, isToDo,
    // isHidden }.
    sync: (states) => {
      steps.forEach(({ id, root, done, status }) => {
        const { isDone = false, text = "", color, isToDo = false, isHidden = false } = states[id] ?? {};
        root.hidden = isHidden;
        root.classList.toggle("is-done", isDone);
        done.hidden = !isDone;
        status.classList.toggle("is-to-do", isToDo);
        const next = JSON.stringify([text, color]);
        if (status.dataset.shown === next) return;
        status.dataset.shown = next;
        status.replaceChildren();
        if (color) {
          const dot = document.createElement("i");
          dot.className = "color-dot";
          dot.style.background = color;
          status.append(dot);
        }
        const label = document.createElement("span");
        label.textContent = text;
        status.append(label);
      });
      syncNext();
    },
    // For a template that didn't load. Its file can still be downloaded.
    showOnly: (id) => {
      steps.forEach((step) => (step.root.hidden = step.id !== id));
      setOpen(id);
    },
  };
};
