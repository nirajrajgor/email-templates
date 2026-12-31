// Steps back through the changes to an email, and forward again, one at a time.

// Changes to one field that follow each other this closely are one step, so
// that an undo takes back a few words and not a letter.
const BURST_MS = 1000;

const DONE = {
  change: "changed",
  reset: "reset",
  move: "moved",
  duplicate: "duplicated",
  remove: "removed",
  restore: "restored",
};
const SENTENCES = {
  "reset all": "All changes reset",
  "your brand": "Your brand added",
};

// Says what a step did, from its name: "text color change" is "Text color changed", and
// "remove section" is "Section removed".
export const describeStep = ({ name }) => {
  if (SENTENCES[name]) return SENTENCES[name];
  const words = name.split(" ");
  const verb = DONE[words[0]] ? words.shift() : words.pop();
  const [first, ...others] = [...words, DONE[verb]].join(" ");
  return first.toUpperCase() + others.join("");
};

const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// readState returns the whole state as arrays and plain objects, which nothing
// may change later on.
export const createHistory = (readState, now = Date.now) => {
  const steps = [];
  // The steps that were undone, with the state after each. The next one to redo is last.
  const undone = [];
  let state = readState();
  let burst = { key: null, time: 0 };

  // Moves the last step of one list to the other, where it keeps the state that it leaves.
  const step = (from, to) => {
    const next = from.pop() ?? null;
    if (next) {
      to.push({ ...next, state });
      state = next.state;
    }
    burst.key = null;
    return next;
  };

  return {
    last: () => steps.at(-1) ?? null,
    next: () => undone.at(-1) ?? null,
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
        return;
      }
      // What was undone came before this change, and would take it away again.
      undone.length = 0;
    },
    // Both return the step with the state to go to, or null when there is none.
    undo: () => step(steps, undone),
    redo: () => step(undone, steps),
  };
};
