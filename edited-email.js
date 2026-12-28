// The email as people have changed it: its texts, links and colors, the order
// of its sections, the brand color and the company name, with an undo that covers all
// of them.
//
// The page and the panel ask it for the email and draw that. It does not know
// about either of them.

import { rethemeCssColor, rethemeHtml } from "./customizer.js";
import {
  describeInboxPreview,
  findMainElement,
  findWrittenLink,
  parseEmail,
  readText,
} from "./email-edits.js";
import { findNamedTexts, findOldNames, hasName, renameHtml, renameText } from "./email-name.js";
import {
  buildEmail,
  copyEdits,
  countChanges,
  describeRef,
  duplicateSection,
  findLinkMismatches,
  findRefs,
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

// Most templates are from this company. The others say their own.
const COMPANY_NAME = "Acme";

const isRecolored = ({ from, to }) => from.toLowerCase() !== to.toLowerCase();

export const createEditedEmail = ({
  brand,
  accent,
  background,
  pinned,
  themedExtra,
  companyName = COMPANY_NAME,
}) => {
  const colors = [
    ...(brand ? [{ label: "Brand color", from: brand, to: brand }] : []),
    ...(brand && accent ? [{ label: "Accent color", from: accent, to: accent }] : []),
  ];
  const name = { from: companyName, to: companyName };
  const edits = new Map();
  // The name and the edits before the name was typed. Each letter starts from here, or
  // the "A" of a new name would be changed again in every text that says "A".
  let beforeName = null;
  // A text that someone changed to the new name by hand has no edit anymore. Once the
  // name is typed, that text follows the next name too.
  const settleName = () => {
    if (!beforeName) return;
    beforeName.edits = beforeName.edits.filter(([key]) => edits.has(key));
  };
  let layout = new Map();
  // Copy numbers are never used twice, so a removed duplicate cannot lend its
  // edits to a new one. An undo leaves this number alone.
  let copyCount = 0;

  // The email is always rebuilt in one direction: the file, then the brand
  // color and the company name, then the edits and the order of the sections. An
  // edited element therefore keeps its own color.
  let originalHtml = null;
  let themedHtml = null;
  let doc = null;
  let containers = [];
  let writtenLink = null;
  // The keys of the texts that say the company name in the file.
  let namedTexts = [];

  const applyTheme = () => {
    const recolored = colors.some(isRecolored)
      ? rethemeHtml(originalHtml, colors, { pinned, themedExtra })
      : originalHtml;
    namedTexts = findNamedTexts(parseEmail(recolored), name.from);
    themedHtml = renameHtml(recolored, name);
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
    name: { ...name },
  });
  const originalState = readState();
  let history = createHistory(readState);

  const restoreState = (state) => {
    originalHtml = state.html;
    edits.clear();
    state.edits.forEach(([key, value]) => edits.set(key, value));
    layout = new Map(state.layout);
    colors.forEach((color, index) => Object.assign(color, state.colors[index]));
    // Edits that were saved before the name could be changed have none.
    Object.assign(name, state.name ?? originalState.name);
    beforeName = null;
    applyTheme();
  };

  const findChangedLayout = (action, section) => {
    if (action === "duplicate") return duplicateSection(layout, section, copyCount + 1);
    if (action === "remove") return removeSection(layout, section);
    return moveSection(layout, section, action === "up" ? -1 : 1);
  };

  const isNamedInFile = (key) => {
    const { id, property } = parseKey(key);
    return namedTexts.includes(`${id}:${property}`);
  };

  // The keys of the texts in the email that say the company name now.
  const findNamePlaces = () => {
    const textKeys = [...edits.keys()].filter((key) => parseKey(key).property.startsWith("text"));
    const keys = [...namedTexts, ...textKeys].flatMap((key) => {
      const { id, property } = parseKey(key);
      return findRefs(containers, layout, id).map((ref) => `${ref}:${property}`);
    });
    return [...new Set(keys)].filter((key) =>
      edits.has(key) ? hasName(edits.get(key), name.to) : isNamedInFile(key),
    );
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
      applyTheme();
    },

    // from is the name in the file, and to the one that the email has now.
    name,
    // False for an email that shows its company only as a logo, or not at all.
    hasName: () => namedTexts.length > 0,
    // An empty name brings back the one in the file.
    setName: (value) => {
      const typed = value.trim();
      beforeName ??= { name: name.to, edits: [...edits], typed: name.to };
      // Deleting or replacing letters means that the name before was typed to its end.
      if (!beforeName.isDeleting && !typed.startsWith(beforeName.typed)) settleName();
      beforeName.isDeleting = typed !== beforeName.typed && beforeName.typed.startsWith(typed);
      beforeName.typed = typed;
      name.to = typed || name.from;
      applyTheme();
      edits.clear();
      beforeName.edits.forEach(([key, before]) => {
        const { id, property } = parseKey(key);
        if (!property.startsWith("text")) return edits.set(key, before);
        const after = renameText(before, { from: beforeName.name, to: name.to });
        const source = readText(doc, doc.nodes[id].texts[property.slice(4)]);
        // Someone may have typed the new name there already.
        if (after !== source) edits.set(key, after);
      });
    },
    // Call this when someone leaves the field.
    settleName,
    countNamePlaces: () => findNamePlaces().length,
    // Whether another text says the company name as well. A text counts too when the
    // name was changed only there, until there is a new name for all of them.
    isNameElsewhere: (key) => {
      const places = findNamePlaces();
      const isNamed = places.includes(key) || (name.from === name.to && isNamedInFile(key));
      return isNamed && places.some((other) => other !== key);
    },
    // What still has the name in the file: "logo", promo "code", and "web" and
    // "email" addresses.
    findOldNames: () => findOldNames(buildEmail(themedHtml, edits, layout), name),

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
      beforeName = null;
      // A chosen color is kept even when it matches, so a later brand color
      // change leaves it alone.
      if (kind !== "color" && value === source) edits.delete(key);
      else edits.set(key, value);
    },
    resetEdit: (key) => {
      beforeName = null;
      edits.delete(key);
    },

    findSection: (ref) => findSection(containers, layout, ref),
    // The actions are up, down, duplicate and remove.
    canChangeSection: (action, section) => Boolean(findChangedLayout(action, section)),
    // Returns the ref that an element of the section has afterwards, or null when
    // it is gone. A change that is not possible leaves everything as it is.
    changeSection: (action, section, ref) => {
      const next = findChangedLayout(action, section);
      if (!next) return ref;
      beforeName = null;
      if (action === "duplicate") {
        copyCount += 1;
        copyEdits(edits, layout, section, copyCount);
      }
      layout = next;
      if (action === "remove") return null;
      return action === "duplicate" ? toCopy(ref, copyCount) : ref;
    },

    countChanges: () =>
      countChanges(containers, layout, edits) +
      colors.filter(isRecolored).length +
      (name.from === name.to ? 0 : 1),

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
