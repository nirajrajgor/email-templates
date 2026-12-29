// Runs something once a press that is going on is over. What someone presses must not
// move before the release, or the click is lost.

let isDown = false;
let waiting = [];
const end = () => {
  isDown = false;
  waiting.forEach((run) => setTimeout(run));
  waiting = [];
};
// The unit tests have no page.
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => (isDown = true), true);
  document.addEventListener("pointerup", end, true);
  document.addEventListener("pointercancel", end, true);
  // The release over the email goes to its own document.
  document.addEventListener("pointerover", ({ target }) => target.matches("iframe") && end(), true);
}

// A tap gives its click right after the pointer is up, so this waits a moment longer.
export const afterPress = (run) => {
  if (isDown) waiting.push(run);
  else setTimeout(run);
};
