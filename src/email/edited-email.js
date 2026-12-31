// The email as people have changed it: its texts, links and colors, the order
// of its sections, the brand color and the company name, with an undo that covers all
// of them.
//
// The page and the panel ask it for the email and draw that. It does not know
// about either of them.

import { rethemeCssColor, rethemeHtml } from "../editor/customizer.js";
import {
  describeInboxPreview,
  findWrittenLink,
  isAddedLink,
  isUnfinishedLink,
  isTextProperty,
  parseEmail,
  readSource,
} from "./email-edits.js";
import { listEmailChanges } from "./change-list.js";
import {
  countName,
  fillName,
  findNamedTexts,
  findOldNames,
  isMarked,
  markName,
  renameHtml,
} from "./email-name.js";
import {
  buildEmail,
  copyEdits,
  describeRef,
  duplicateSection,
  findCurrentMoves,
  findLinkMismatches,
  findLinks,
  findPlaceBefore,
  findRefs,
  findSection,
  findSections,
  isPresent,
  listShownEdits,
  moveEdits,
  moveSection,
  parseKey,
  removeSection,
  revertSectionChange,
  toCopy,
  toPlaceKey,
  upgradeEdits,
} from "./email-sections.js";
import { createHistory } from "./history.js";
import { findLogos, findOtherLogos } from "./other-logos.js";
import { checkReadability } from "./readability.js";
import { isSameText } from "./rich-text.js";

// Most templates are from this company. The others say their own.
const COMPANY_NAME = "Acme";

// Runs build again only when one of the inputs is another one. So an input that changes
// has to be replaced, and never changed in place.
const remember = (build) => {
  let last = null;
  return (...inputs) => {
    if (!last || inputs.some((input, index) => input !== last.inputs[index])) {
      last = { inputs, result: build(...inputs) };
    }
    return last.result;
  };
};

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
  // The parts of the brand that people put in with one press: a name, color and logo. They
  // are one change for as long as they stay like that.
  let brandParts = {};
  // The edits as they are saved, with marks for the company name in the texts, and the
  // same edits with the name filled in, which are replaced with each change.
  const markedEdits = new Map();
  let edits = new Map();
  // The colors that were picked for people because the brand color was hard to read. They
  // are only right for that one, so another brand color takes them away.
  let fixes = new Map();
  let layout = new Map();
  // Where removed sections were. See findPlaceBefore.
  let places = new Map();
  // The sections that people moved, by toPlaceKey, so that the list names those, and not
  // the ones that made room.
  let moves = new Set();
  // The size of each new picture by its link. It says nothing about the email, so an
  // undo leaves it alone.
  let pictures = new Map();
  // Copy numbers are never used twice, so a removed duplicate cannot lend its
  // edits to a new one. An undo leaves this number alone.
  let copyCount = 0;

  // The email is always rebuilt in one direction: the file, then the brand
  // color and the company name, then the edits and the order of the sections. An
  // edited element therefore keeps its own color.
  let originalHtml = null;
  let originalDoc = null;
  let themedHtml = null;
  // The same email with the name in the file, and with the one it has now.
  let fileDoc = null;
  let doc = null;
  let containers = [];
  let writtenLink = null;
  // The keys of the texts that say the company name in the file, with how often.
  let namedTexts = new Map();

  const applyTheme = () => {
    const recolored = colors.some(isRecolored)
      ? rethemeHtml(originalHtml, colors, { pinned, themedExtra })
      : originalHtml;
    if (originalDoc?.html !== originalHtml) originalDoc = parseEmail(originalHtml);
    fileDoc = parseEmail(recolored);
    namedTexts = findNamedTexts(fileDoc, name.from);
    themedHtml = renameHtml(recolored, name);
    doc = parseEmail(themedHtml);
    containers = findSections(doc, layout);
    writtenLink = findWrittenLink(doc);
  };

  // A new logo is not of the company in the file, and until people type their own name,
  // the email doesn't know whose it is.
  const getLogoName = () => (name.from === name.to ? "Logo" : name.to);

  const listPictures = () =>
    [...edits].filter(([key]) => parseKey(key).property === "src").map(([, src]) => src);

  const isText = (key) => isTextProperty(parseKey(key).property);
  // The same text in the file, for one in a duplicate.
  const toFileKey = (key) => {
    const { id, property } = parseKey(key);
    return `${id}:${property}`;
  };
  const isNamedInFile = (key) => namedTexts.has(toFileKey(key));

  // A text that has the new name already, because someone typed it there, is no edit.
  const fillEdits = () => {
    // A text that is back to the one in the file has no added links, so their addresses
    // go too. Another link would get them otherwise.
    [...markedEdits.keys()].forEach((key) => {
      const { ref, property } = parseKey(key);
      if (isAddedLink(property) && !markedEdits.has(`${ref}:rich`)) markedEdits.delete(key);
    });
    edits = new Map();
    markedEdits.forEach((marked, key) => {
      const value = isText(key) ? fillName(marked, name.to) : marked;
      if (!isText(key) || !isSameText(value, readSource(doc, toFileKey(key)))) edits.set(key, value);
    });
  };

  // People can type the new name in a text first, and then change it for the whole
  // email. From then on that text follows the name too.
  const settleName = (canFollow = isText) => {
    markedEdits.forEach((value, key) => {
      if (canFollow(key) && !isMarked(value)) markedEdits.set(key, markName(value, name.to));
    });
  };

  // Everything that a change can touch. An undo puts back the state before it.
  // The file is part of it, because edits are stored by position in that file,
  // and it can be a newer one on the next visit.
  const readState = () => ({
    html: originalHtml,
    edits: [...markedEdits],
    layout: [...layout],
    places: [...places],
    moves: [...moves],
    fixes: [...fixes],
    colors: colors.map((color) => ({ ...color })),
    name: { ...name },
    brand: { ...brandParts },
  });
  const originalState = readState();
  let history = createHistory(readState);

  const restoreState = (state) => {
    originalHtml = state.html;
    markedEdits.clear();
    layout = new Map(state.layout);
    places = new Map(state.places);
    moves = new Set(state.moves);
    // Edits that were saved before there were any have none.
    fixes = new Map(state.fixes);
    colors.forEach((color, index) => Object.assign(color, state.colors[index]));
    // Edits that were saved before the name could be changed have none.
    Object.assign(name, state.name ?? originalState.name);
    brandParts = { ...state.brand };
    applyTheme();
    // One edit to an element that is not in the file must not take the others with it.
    const known = state.edits.filter(([key]) => fileDoc.nodes[parseKey(key).id]);
    upgradeEdits(fileDoc, known, (text) => markName(text, name.from)).forEach(
      ([key, value]) => markedEdits.set(key, value),
    );
    settleName();
    fillEdits();
  };

  const goTo = (step) => {
    if (step) restoreState(step.state);
    return step;
  };

  const findChangedLayout = (action, section) => {
    if (action === "duplicate") return duplicateSection(layout, section, copyCount + 1);
    if (action === "remove") return removeSection(layout, section);
    return moveSection(layout, section, action === "up" ? -1 : 1);
  };

  const countNameIn = (key) =>
    edits.has(key)
      ? countName(markedEdits.get(key), name.to)
      : (namedTexts.get(toFileKey(key)) ?? 0);
  // The keys of the texts in the email that say the company name now.
  const findNamePlaces = () => {
    const keys = [...namedTexts.keys(), ...[...edits.keys()].filter(isText)].flatMap((key) => {
      const { id, property } = parseKey(key);
      return findRefs(containers, layout, id).map((ref) => `${ref}:${property}`);
    });
    return [...new Set(keys)].filter(countNameIn);
  };

  // One letter that someone types asks for the email several times, and building it is
  // most of the work.
  const createBuild = (withIds) =>
    remember((html, own, order, sizes, logoName) =>
      buildEmail(html, own, order, { withIds, pictures: sizes, logoName }),
    );
  const buildPlain = createBuild(false);
  const buildWithIds = createBuild(true);
  const getHtml = ({ withIds = false } = {}) =>
    (withIds ? buildWithIds : buildPlain)(themedHtml, edits, layout, pictures, getLogoName());
  // The email that shows, with ids.
  const parseShown = remember(parseEmail);
  const getShownDoc = () => parseShown(getHtml({ withIds: true }));

  const readLogoSource = () => ({ doc, containers, shown: getShownDoc(), edits });
  const getLogos = () => findLogos(readLogoSource());

  // The parts of the brand that nobody changed since they were put in.
  const findBrandParts = () => {
    const [main] = getLogos().logos;
    return Object.fromEntries(
      Object.entries({
        name: name.to !== name.from && name.to === brandParts.name,
        logo: main?.link !== undefined && main.link === brandParts.logo,
        color: colors.length > 0 && isRecolored(colors[0]) && colors[0].to === brandParts.color,
      }).filter(([, isKept]) => isKept),
    );
  };

  const isFix = (key, value) => value === (fixes.get(key) ?? fixes.get(toFileKey(key)));

  // Everything that people can take back on its own, as listEmailChanges describes it. The
  // changes to the whole email come first.
  const findChanges = () => {
    const brand = findBrandParts();
    // One part is better known by its own name.
    const isBrand = Object.keys(brand).length > 1;
    const { logos } = getLogos();
    const skip = new Set();
    const changes = [];
    const add = (change) => changes.push({ kind: "edited", ref: null, ...change });

    if (isBrand) {
      const parts = Object.keys(brand).join(", ").replace(/, ([^,]*)$/, " and $1");
      add({
        id: "brand",
        label: "Your brand",
        detail: brand.name ? `${name.to} ${parts}` : parts[0].toUpperCase() + parts.slice(1),
        parts: brand,
      });
      if (brand.logo) {
        logos
          .filter(({ link }) => link === brandParts.logo)
          .forEach(({ ref }) => skip.add(`${ref}:src`));
      }
    }
    if (name.from !== name.to && !(isBrand && brand.name)) {
      add({ id: "name", label: "Company name", detail: name.to });
    }
    const isLogoKey = (key) => logos.some(({ ref }) => key === `${ref}:src`);
    const logoKeys = [...edits.keys()].filter((key) => isLogoKey(key) && !skip.has(key));
    if (logoKeys.length) {
      logoKeys.forEach((key) => skip.add(key));
      const links = new Set(logoKeys.map((key) => edits.get(key)));
      const [link] = links;
      add({
        id: "logo",
        label: "Logo",
        detail: links.size > 1 ? `${links.size} pictures` : link.replace(/^data:.*/s, "Your picture"),
        keys: logoKeys,
      });
    }
    colors
      .filter((color) => isRecolored(color) && !(isBrand && brand.color && color === colors[0]))
      .forEach((color) =>
        add({ id: `color:${color.label}`, label: color.label, detail: color.to, color }),
      );
    const fixedKeys = listShownEdits(doc, containers, layout, edits).filter((key) =>
      isFix(key, edits.get(key)),
    );
    if (fixedKeys.length) {
      fixedKeys.forEach((key) => skip.add(key));
      const { size } = new Set(fixedKeys.map((key) => parseKey(key).ref));
      add({
        id: "fixes",
        label: "Easy-to-read colors",
        detail: `In ${size} ${size === 1 ? "text" : "texts"}`,
        keys: fixedKeys,
      });
    }
    return [
      ...changes,
      ...listEmailChanges({
        doc,
        containers,
        layout,
        moves,
        edits,
        logoName: getLogoName(),
        inboxPreview: describeInboxPreview(doc, edits),
        skip,
      }),
    ];
  };
  // The page asks for this several times with each letter.
  const rememberChanges = remember(findChanges);
  const listChanges = () =>
    doc
      ? rememberChanges(doc, edits, layout, moves, brandParts, fixes, JSON.stringify([name, colors]))
      : [];

  const deleteEdits = (keys) => {
    keys.forEach((key) => markedEdits.delete(key));
    fillEdits();
  };

  const setName = (value) => {
    // Half an emoji can't be written in a link, and the parser takes a name of only
    // spaces for an empty text.
    const typed = value.replace(/\p{Cs}/gu, "").replace(/^[\s\u200c]+|[\s\u200c]+$/g, "");
    // More letters go on with the same name. Anything else starts a new one. The name
    // can be half typed here, and so be a word of a text that never had the name.
    if (!typed.startsWith(name.to)) settleName(isNamedInFile);
    name.to = typed || name.from;
    applyTheme();
    fillEdits();
  };

  const setColor = (color, value) => {
    color.to = value;
    applyTheme();
    markedEdits.forEach((edit, key) => {
      // A duplicate has the color of its original.
      if (isFix(key, edit)) markedEdits.delete(key);
    });
    fixes = new Map();
    fillEdits();
  };

  const setLogo = (value) => {
    const link = value.trim();
    const { logos } = getLogos();
    const [main] = logos;
    logos
      .filter((logo) => logo.link === main.link && (main.link || logo.isDark === main.isDark))
      .forEach(({ ref }) => {
        if (link) markedEdits.set(`${ref}:src`, link);
        else markedEdits.delete(`${ref}:src`);
      });
    fillEdits();
  };

  return {
    // The rest works once this has the file. saved is what getSaved returned on
    // an earlier visit, if anything. It opens the file it was made on, and a
    // reset opens this one.
    load: (html, saved) => {
      originalState.html = html;
      copyCount = saved?.copyCount ?? 0;
      pictures = new Map(saved?.pictures);
      restoreState(saved ?? originalState);
      history = createHistory(readState);
    },
    // With the edits in removed sections, which can come back. Nothing brings back a
    // removed duplicate, except for an undo.
    getSaved: () => ({
      ...readState(),
      edits: [...markedEdits].filter(([key]) => {
        const { ref, copy } = parseKey(key);
        return !copy || isPresent(containers, layout, ref);
      }),
      copyCount,
      pictures: [...pictures].filter(([src]) => listPictures().includes(src)),
    }),
    isLoaded: () => originalHtml !== null,
    getHtml,

    // The links of the pictures that people put in the email.
    listPictures,
    // Call this once the size of one is known, so that a new logo fits. Returns whether
    // that is news.
    setPictureSize: (src, { width, height }) => {
      const known = pictures.get(src);
      if (known?.width === width && known.height === height) return false;
      pictures = new Map(pictures).set(src, { width, height });
      return true;
    },

    // The logos of the company, with the first one as the logo of the email. See findLogos.
    findLogos: getLogos,
    // Changes the logo of the email, and with it each one that shows the same picture. A
    // sample logo on another background needs another version, so that one stays. An empty
    // link brings back the sample.
    setLogo,
    resetLogos: () => {
      getLogos().logos.forEach(({ ref }) => markedEdits.delete(`${ref}:src`));
      fillEdits();
    },
    // The other logos of the company, for one with a new picture. oldLinks are the
    // pictures that it had before.
    findOtherLogos: (ref, oldLinks) => findOtherLogos({ ...readLogoSource(), ref, oldLinks }),
    // Puts the picture of one logo in others, with the description that people gave it.
    copyLogo: (ref, others) => {
      others.forEach((other) => {
        markedEdits.set(`${other}:src`, markedEdits.get(`${ref}:src`));
        const description = markedEdits.get(`${ref}:alt`);
        const key = `${other}:alt`;
        if (description !== undefined && !markedEdits.has(key)) markedEdits.set(key, description);
      });
      fillEdits();
    },

    // Each has a label, and the color it went from and to.
    colors,
    getBackground: () =>
      colors.some(isRecolored)
        ? rethemeCssColor(background, colors, { pinned, themedExtra })
        : background,
    setColor,

    // from is the name in the file, and to the one that the email has now.
    name,
    // False for an email that shows its company only as a logo, or not at all.
    hasName: () => namedTexts.size > 0,
    // An empty name brings back the one in the file.
    setName,
    // Puts in a name, a color and a logo at once, or those of them that there are.
    useBrand: (brand) => {
      if (brand.name) {
        setName(brand.name);
        settleName();
      }
      if (brand.color) setColor(colors[0], brand.color);
      if (brand.logo) setLogo(brand.logo);
      brandParts = {
        ...brandParts,
        ...(brand.name && { name: name.to }),
        ...(brand.color && { color: colors[0].to }),
        ...(brand.logo && { logo: brand.logo.trim() }),
      };
    },
    // The name, the brand color and the logo, each with from and to, for an email that has
    // them. A logo counts once it has loaded, so not while its link is half typed.
    getBrandParts: () => {
      const [logo] = getLogos().logos;
      return {
        ...(namedTexts.size && { name: { ...name } }),
        ...(colors.length && {
          color: { from: colors[0].from.toLowerCase(), to: colors[0].to.toLowerCase() },
        }),
        ...(logo && { logo: { from: "", to: pictures.has(logo.link) ? logo.link : "" } }),
      };
    },
    // Call this when someone leaves the field.
    settleName: () => settleName(),
    countNamePlaces: () =>
      findNamePlaces().reduce((count, key) => count + countNameIn(key), 0),
    // Whether another text says the company name as well. A text counts too when the
    // name was changed only there, until there is a new name for all of them.
    isNameElsewhere: (key) => {
      const places = findNamePlaces();
      const isNamed = places.includes(key) || (name.from === name.to && isNamedInFile(key));
      return isNamed && places.some((other) => other !== key);
    },
    // What still has the name in the file: "logo", promo "code", and "web" and
    // "email" addresses.
    findOldNames: () => findOldNames(getShownDoc(), name),

    // Elements are named by their ref, such as "12", or "12~1" in a duplicate.
    isPresent: (ref) => isPresent(containers, layout, ref),
    describe: (ref) => describeRef(doc, containers, ref, edits, getLogoName()),
    describeInboxPreview: () => describeInboxPreview(doc, edits),
    findLinkMismatches: () => findLinkMismatches(writtenLink, containers, layout, edits),
    // The links that people have to give an address, with those that have got one, so that
    // they can still be changed. Each has the key and the field of the link, its words, and
    // whether it is still to do.
    listLinks: () =>
      findLinks(getShownDoc()).flatMap(({ key, link, words }) => {
        const isUnfinished = isUnfinishedLink(link);
        if (!isUnfinished && !edits.has(key)) return [];
        const element = describeRef(doc, containers, parseKey(key).ref, edits, getLogoName());
        const field = element?.fields.find((other) => other.key === key);
        if (!field || !(isUnfinished || isUnfinishedLink(field.source))) return [];
        return [{ key, field, link, words, isUnfinished }];
      }),

    // The texts and logos that a change made hard to read. See checkReadability.
    checkReadability: (getPicture, after) =>
      listChanges().length
        ? checkReadability({
            doc: getShownDoc(),
            fileDoc: originalDoc,
            getPicture,
            after,
          })
        : { found: [], unchecked: [] },
    // Gives texts the colors that checkReadability found for them.
    fixColors: (colorFixes) => {
      fixes = new Map(fixes);
      colorFixes.forEach(({ key, value }) => {
        if (!markedEdits.has(key)) fixes.set(key, value);
        markedEdits.set(key, value);
      });
      fillEdits();
    },

    getEdit: (key) => edits.get(key),
    isEdited: (key) => edits.has(key),
    setEdit: ({ kind, key, source }, value) => {
      // A chosen color is kept even when it matches, so a later brand color
      // change leaves it alone.
      if (kind !== "color" && isSameText(value, source)) markedEdits.delete(key);
      else markedEdits.set(key, isText(key) ? markName(value, name.to) : value);
      fillEdits();
    },
    resetEdit: (key) => {
      markedEdits.delete(key);
      fillEdits();
    },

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
        copyEdits(markedEdits, layout, section, copyCount);
        fillEdits();
      }
      if (action === "remove") {
        // The last one of a section can be a duplicate, and has to come back as it was.
        const { id } = parseKey(`${section.ref}:`);
        if (!findRefs(containers, next, id).length) {
          if (section.copy) moveEdits(markedEdits, section);
          fillEdits();
          const place = findPlaceBefore(layout, section);
          places = new Map(places).set(toPlaceKey(section), place);
        }
      }
      layout = next;
      if (action === "up" || action === "down") moves = new Set(moves).add(toPlaceKey(section));
      moves = findCurrentMoves(containers, layout, moves);
      if (action === "remove") return null;
      return action === "duplicate" ? toCopy(ref, copyCount) : ref;
    },

    // See findChanges.
    listChanges,
    countChanges: () => listChanges().length,
    // Takes back one of those, and leaves the others as they are.
    resetChange: ({ id, parts, keys, color, section }) => {
      if (section) {
        layout = revertSectionChange(containers, layout, { places, moves }, section);
        // The whole list is in the file's order again, and what comes back there is too.
        if (section.kind === "moved") {
          const id = `${section.container.id}:`;
          moves = new Set([...moves].filter((key) => !key.startsWith(id)));
        }
        moves = findCurrentMoves(containers, layout, moves);
      }
      if (id === "name" || parts?.name) setName("");
      if (parts?.logo) {
        const { logos } = getLogos();
        const own = logos.filter(({ link }) => link === brandParts.logo);
        deleteEdits(own.map(({ ref }) => `${ref}:src`));
      }
      if (color || parts?.color) {
        const item = color ?? colors[0];
        setColor(item, item.from);
      }
      if (keys) deleteEdits(keys);
    },

    // Call this after each change, with what createHistory takes.
    record: (change) => history.record(change),
    lastStep: () => history.last(),
    // The step that redo brings back.
    nextStep: () => history.next(),
    // Both return the step, or null when there is none.
    undo: () => goTo(history.undo()),
    redo: () => goTo(history.redo()),
    reset: () => restoreState(originalState),
  };
};
