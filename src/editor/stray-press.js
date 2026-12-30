// The page changes after a click, and the second one of a double-click then lands on what is
// there now. Someone who meant to press that would not be so quick.

const TIME = 500;
const DISTANCE = 24;

// Returns whether a click on a button is the second one of a double-click that began
// elsewhere. isOwn says of an element whether a click on it does not count as the first.
export const watchPresses = (isOwn = () => false) => {
  let last = null;
  let before = null;
  document.addEventListener(
    "click",
    (event) => {
      if (!event.detail) return;
      before = last;
      if (!isOwn(event.target)) last = event;
    },
    true,
  );
  // Someone who typed in between did not double-click.
  document.addEventListener("input", ({ inputType }) => inputType && (last = null), true);
  return ({ detail, timeStamp, clientX, clientY }) =>
    detail > 0 &&
    before !== null &&
    timeStamp - before.timeStamp < TIME &&
    Math.hypot(clientX - before.clientX, clientY - before.clientY) < DISTANCE;
};
