// Steps back through the changes to an email, one at a time.

// Changes to one field that follow each other this closely are one step, so
// that an undo takes back a few words and not a letter.
const BURST_MS = 1000;

const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// readState returns the whole state as arrays and plain objects, which nothing
// may change later on.
export const createHistory = (readState, now = Date.now) => {
  const steps = [];
  let state = readState();
  let burst = { key: null, time: 0 };

  return {
    last: () => steps.at(-1) ?? null,
    // Call this after each change. name says what changed, target is what was
    // selected, and key is the field, for a change that can be part of a burst.
    record: ({ name, target, key = null }) => {
      const time = now();
      const isBurst =
        key !== null && key === burst.key && time - burst.time < BURST_MS;
      if (!isBurst) steps.push({ name, target, state });
      state = readState();
      burst = { key, time };
      // Typing something and deleting it again changes nothing.
      if (isSame(steps.at(-1).state, state)) {
        steps.pop();
        burst.key = null;
      }
    },
    // Returns the step to go back to, or null when there is none.
    undo: () => {
      const step = steps.pop() ?? null;
      if (step) state = step.state;
      burst.key = null;
      return step;
    },
  };
};
