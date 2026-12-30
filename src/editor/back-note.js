// The line at the top of the panel for someone who comes back to an email that they changed.
// It goes away for good once they go on.

import { describeCount } from "./change-list.js";
import { watchPresses } from "./stray-press.js";

export const initBackNote = ({ onSee }) => {
  const container = document.getElementById("back-note");
  const text = document.getElementById("back-text");
  const isStray = watchPresses();
  const hide = () => (container.hidden = true);

  document.getElementById("see-changes").addEventListener("click", (event) => {
    if (isStray(event)) return;
    hide();
    onSee({ isKeyboard: event.detail === 0 });
  });
  document.getElementById("close-back").addEventListener("click", () => {
    hide();
    // The button is gone, so a keyboard user would lose their place.
    document.querySelector(".step.is-open .step-head").focus({ preventScroll: true });
  });

  return {
    show: (count) => {
      container.hidden = !count;
      text.textContent = `${describeCount(count)} from last time`;
    },
    hide,
  };
};
