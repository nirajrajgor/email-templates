// The email as people have changed it: its texts, links and colors, the order
// of its sections and the brand color, with an undo that covers all of them.
//
// The page and the panel ask it for the email and draw that. It does not know
// about either of them.

import { rethemeCssColor, rethemeHtml } from "./customizer.js";
import {
  describeInboxPreview,
  findMainElement,
  findWrittenLink,
  parseEmail,
} from "./email-edits.js";
import {
  buildEmail,
  copyEdits,
  countChanges,
  describeRef,
  duplicateSection,
  findLinkMismatches,
  findSection,
  findSections,
  findUnfinishedLinks,
  isPresent,
  moveSection,
  parseKey,
  removeSection,
  toCopy,
} from "./email-sections.js";
import { createHistory } from "./history.js";

const isRecolored = ({ from, to }) => from.toLowerCase() !== to.toLowerCase();

export const createEditedEmail = ({
  brand,
  accent,
  background,
  pinned,
  themedExtra,
}) => {
  const colors = [
    ...(brand ? [{ label: "Brand color", from: brand, to: brand }] : []),
    ...(brand && accent ? [{ label: "Accent color", from: accent, to: accent }] : []),
  ];
  const edits = new Map();
  let layout = new Map();
  // Copy numbers are never used twice, so a removed duplicate cannot lend its
  // edits to a new one. An undo leaves this number alone.
  let copyCount = 0;

  // The email is always rebuilt in one direction: the file, then the brand
  // color, then the edits and the order of the sections. An edited element
  // therefore keeps its own color.
  let originalHtml = null;
  let themedHtml = null;
  let doc = null;
  let containers = [];
  let writtenLink = null;

  const applyColors = () => {
    themedHtml = colors.some(isRecolored)
      ? rethemeHtml(originalHtml, colors, { pinned, themedExtra })
      : originalHtml;
    doc = parseEmail(themedHtml);
    containers = findSections(doc);
    writtenLink = findWrittenLink(doc);
  };

  // Everything that a change can touch. An undo puts back the state before it.
  // The file is part of it, because edits are stored by position in that file,
  // and it can be a newer one on the next visit.
  const readState = () => ({
    html: originalHtml,
    edits: [...edits],
    layout: [...layout],
    colors: colors.map((color) => ({ ...color })),
  });
  const originalState = readState();
  let history = createHistory(readState);

  const restoreState = (state) => {
    originalHtml = state.html;
    edits.clear();
    state.edits.forEach(([key, value]) => edits.set(key, value));
    layout = new Map(state.layout);
    colors.forEach((color, index) => Object.assign(color, state.colors[index]));
    applyColors();
  };

  const findChangedLayout = (action, section) => {
    if (action === "duplicate") return duplicateSection(layout, section, copyCount + 1);
    if (action === "remove") return removeSection(layout, section);
    return moveSection(layout, section, action === "up" ? -1 : 1);
  };

  return {
    // The rest works once this has the file. saved is what getSaved returned on
    // an earlier visit, if anything. It opens the file it was made on, and a
    // reset opens this one.
    load: (html, saved) => {
      originalState.html = html;
      copyCount = saved?.copyCount ?? 0;
      restoreState(saved ?? originalState);
      history = createHistory(readState);
    },
    // Without the edits in removed sections, which only an undo could bring back.
    getSaved: () => ({
      ...readState(),
      edits: [...edits].filter(([key]) =>
        isPresent(containers, layout, parseKey(key).ref),
      ),
      copyCount,
    }),
    isLoaded: () => originalHtml !== null,
    getHtml: (options) => buildEmail(themedHtml, edits, layout, options),

    // Each has a label, and the color it went from and to.
    colors,
    getBackground: () =>
      colors.some(isRecolored)
        ? rethemeCssColor(background, colors, { pinned, themedExtra })
        : background,
    setColor: (color, value) => {
      color.to = value;
      applyColors();
    },

    // Elements are named by their ref, such as "12", or "12~1" in a duplicate.
    isPresent: (ref) => isPresent(containers, layout, ref),
    describe: (ref) => describeRef(doc, containers, ref, edits),
    describeInboxPreview: () => describeInboxPreview(doc, edits),
    findMainRef: () => {
      const main = findMainElement(doc);
      return main && String(main.id);
    },
    findLinkMismatches: () => findLinkMismatches(writtenLink, containers, layout, edits),
    // Starts with the next one after the element with this ref.
    findUnfinishedLinks: (ref) => findUnfinishedLinks(themedHtml, edits, layout, ref),

    getEdit: (key) => edits.get(key),
    isEdited: (key) => edits.has(key),
    setEdit: ({ kind, key, source }, value) => {
      // A chosen color is kept even when it matches, so a later brand color
      // change leaves it alone.
      if (kind !== "color" && value === source) edits.delete(key);
      else edits.set(key, value);
    },
    resetEdit: (key) => edits.delete(key),

    findSection: (ref) => findSection(containers, layout, ref),
    // The actions are up, down, duplicate and remove.
    canChangeSection: (action, section) => Boolean(findChangedLayout(action, section)),
    // Returns the ref that an element of the section has afterwards, or null when
    // it is gone. A change that is not possible leaves everything as it is.
    changeSection: (action, section, ref) => {
      const next = findChangedLayout(action, section);
      if (!next) return ref;
      if (action === "duplicate") {
        copyCount += 1;
        copyEdits(edits, layout, section, copyCount);
      }
      layout = next;
      if (action === "remove") return null;
      return action === "duplicate" ? toCopy(ref, copyCount) : ref;
    },

    countChanges: () =>
      countChanges(containers, layout, edits) + colors.filter(isRecolored).length,

    // Call this after each change, with what createHistory takes.
    record: (change) => history.record(change),
    lastStep: () => history.last(),
    // Returns the undone step, or null when there is none.
    undo: () => {
      const step = history.undo();
      if (step) restoreState(step.state);
      return step;
    },
    reset: () => restoreState(originalState),
  };
};
