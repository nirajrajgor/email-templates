// The text of one element, with its links and bold words. It is a list of runs, each
// with its characters and the marks around them, from the outside in:
// [["Read the "], ["new terms", 14], [" today."]]. A line break is "\n".
//
// A mark is the id of an element in the file, such as 14, or a new one: "bold", or
// "link1" for a link. Nothing here knows about HTML or the page.
//
// A text can also be a plain string, for the few that have no runs.

const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export const isSameText = isSame;

export const toRuns = (text) => (typeof text === "string" ? [[text]] : text);

export const toText = (text) => toRuns(text).map(([characters]) => characters).join("");

export const mapText = (text, change) =>
  typeof text === "string"
    ? change(text)
    : joinRuns(text.map(([characters, ...marks]) => [change(characters), ...marks]));

// Leaves out empty runs, and joins those next to each other with the same marks.
export const joinRuns = (runs) => {
  const joined = [];
  runs.forEach(([characters, ...marks]) => {
    if (!characters) return;
    const last = joined.at(-1);
    if (last && isSame(last.slice(1), marks)) last[0] += characters;
    else joined.push([characters, ...marks]);
  });
  return joined;
};

export const sliceRuns = (runs, start, end = Infinity) => {
  let at = 0;
  return joinRuns(
    runs.map(([characters, ...marks]) => {
      const from = at;
      at += characters.length;
      return [characters.slice(Math.max(0, start - from), Math.max(0, end - from)), ...marks];
    }),
  );
};

// The marks that all of these runs have.
export const findShared = (runs) => {
  const [first = [], ...others] = runs.map(([, ...marks]) => marks);
  return first.filter((mark) => others.every((marks) => marks.includes(mark)));
};

export const listMarks = (runs) => [...new Set(runs.flatMap(([, ...marks]) => marks))];

// What was typed takes the marks of the text it replaces. In between, it goes on
// with the text before it, but a link ends where its last word ends.
export const findTypingMarks = (runs, start, end, isLink) => {
  if (end > start) return findShared(sliceRuns(runs, start, end));
  const after = sliceRuns(runs, start, start + 1);
  if (!start) return findShared(after).filter((mark) => !isLink(mark));
  const next = findShared(after);
  return findShared(sliceRuns(runs, start - 1, start)).filter(
    (mark) => !isLink(mark) || next.includes(mark),
  );
};

export const replaceRuns = (runs, start, end, characters, marks) =>
  joinRuns([...sliceRuns(runs, 0, start), [characters, ...marks], ...sliceRuns(runs, end)]);

const changeMarks = (runs, start, end, change) =>
  joinRuns([
    ...sliceRuns(runs, 0, start),
    ...sliceRuns(runs, start, end).map(([characters, ...marks]) => [characters, ...change(marks)]),
    ...sliceRuns(runs, end),
  ]);

// Takes the marks of one kind off.
export const removeMarks = (runs, start, end, isKind) =>
  changeMarks(runs, start, end, (marks) => marks.filter((mark) => !isKind(mark)));

// Gives all of the text this mark, instead of others of its kind. A link goes around
// the other marks, so that it stays one link when only some of its words are bold.
export const addMark = (runs, start, end, mark, isKind, { isOuter = false } = {}) =>
  changeMarks(runs, start, end, (marks) => {
    const others = marks.filter((other) => !isKind(other));
    return isOuter ? [mark, ...others] : [...others, mark];
  });

// Where the marks of a kind around this place start and end, or null.
export const findMarked = (runs, place, isKind) => {
  let at = 0;
  const pieces = runs.map(([characters, ...marks]) => {
    const start = at;
    at += characters.length;
    return { start, end: at, mark: marks.find(isKind) };
  });
  const index = pieces.findIndex(
    ({ start, end, mark }) => mark !== undefined && start <= place && place <= end,
  );
  if (index < 0) return null;
  const { mark } = pieces[index];
  let [first, last] = [index, index];
  while (pieces[first - 1]?.mark === mark) first -= 1;
  while (pieces[last + 1]?.mark === mark) last += 1;
  return { start: pieces[first].start, end: pieces[last].end };
};

// What someone typed, pasted or deleted, from the text before and after it. This goes
// for every keyboard, since some of them only report the result. The text behind the
// caret did not change, and selection is what was selected before, if anything.
export const findTyped = (before, after, caret, selection) => {
  const { start = 0, end = 0 } = selection ?? {};
  const added = after.length - before.length + end - start;
  const isReplaced =
    end > start &&
    added >= 0 &&
    after.startsWith(before.slice(0, start)) &&
    after.endsWith(before.slice(end));
  if (isReplaced) return { start, end, characters: after.slice(start, start + added) };

  let tail = 0;
  const isSameTail = () => before.at(-1 - tail) === after.at(-1 - tail);
  while (tail < Math.min(before.length, after.length - caret) && isSameTail()) tail += 1;
  const room = Math.min(before.length, after.length) - tail;
  let head = 0;
  while (head < room && before[head] === after[head]) head += 1;
  return {
    start: head,
    end: before.length - tail,
    characters: after.slice(head, after.length - tail),
  };
};

const isSpace = (character) => /[ \t\r\f]/.test(character);

// How many characters a browser shows before each place in a text. Spaces next to each
// other show as one, and those at the start or the end of a line not at all.
export const countShown = (text) => {
  // Whether the line has something to show from this place on.
  const hasMore = [];
  for (let index = text.length - 1; index >= 0; index -= 1) {
    if (text[index] === "\n") hasMore[index] = false;
    else hasMore[index] = !isSpace(text[index]) || Boolean(hasMore[index + 1]);
  }
  const counts = [0];
  for (let index = 0; index < text.length; index += 1) {
    const before = text[index - 1] ?? "\n";
    const isHidden =
      isSpace(text[index]) && (before === "\n" || isSpace(before) || !hasMore[index]);
    counts.push(counts[index] + (isHidden ? 0 : 1));
  }
  return counts;
};

// How much two texts share at their start, and after that at their end.
const findSameEnds = (before, after) => {
  const shared = Math.min(before.length, after.length);
  let head = 0;
  while (head < shared && before[head] === after[head]) head += 1;
  let tail = 0;
  while (tail < shared - head && before.at(-1 - tail) === after.at(-1 - tail)) tail += 1;
  return { head, tail };
};

const readShown = (text, counts) =>
  text
    .split("")
    .filter((_, index) => counts[index + 1] > counts[index])
    .map((character) => (isSpace(character) ? " " : character))
    .join("");

// The place in a text for a place in the same text as a page has it, where a line of the
// file and the space around it can be many spaces. The page can still show the text from
// before the last change. Then a place behind the change moves along with it, and one in
// it goes to its end.
export const findShownPlace = (text, shown, place) => {
  const [from, to] = [countShown(shown), countShown(text)];
  const [before, after] = [readShown(shown, from), readShown(text, to)];
  let count = from[place];
  if (before !== after) {
    const { head, tail } = findSameEnds(before, after);
    const rest = before.length - count;
    if (count > head) count = after.length - Math.min(rest, tail);
  }
  return to.findLastIndex((other) => other <= count);
};

// The word around a place, as a double-click selects it. Without a word there, it is
// the space or the mark at that place.
export const findWord = (text, place) => {
  if (!text || !Intl.Segmenter) return { start: place, end: place };
  const words = new Intl.Segmenter(undefined, { granularity: "word" }).segment(text);
  const after = words.containing(Math.min(place, text.length - 1));
  // A click on the last letter of a word is nearer to the end of that word.
  const before = place > 0 && !after.isWordLike ? words.containing(place - 1) : after;
  const { index, segment } = before.isWordLike ? before : after;
  return { start: index, end: index + segment.length };
};

// Where the caret goes in a text that an undo changed. at is where it was in the text
// before, which is the end of what was typed last. So it stays there, behind the words
// that came back or where the typed ones were. After a change further on, it goes to the
// end of that one.
export const findCaretAfter = (before, at, after) => {
  const rest = before.length - at;
  if (rest <= after.length && before.slice(at) === after.slice(after.length - rest)) {
    return after.length - rest;
  }
  return after.length - findSameEnds(before, after).tail;
};
