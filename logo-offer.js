// The box under the link of a new logo that offers to replace the company's other logos.

import { createButton, createElement } from "./offer-box.js";

const describe = ({ refs, isOld, place, version }) => {
  const isOne = refs.length === 1;
  const where = place ? `further ${place}` : "in this email";
  const which = isOne ? "The logo" : `${refs.length} logos`;
  const title = isOld
    ? `${which} ${where} still ${isOne ? "has" : "have"} your last picture.`
    : `${isOne ? "There's another Acme logo" : `There are ${refs.length} more Acme logos`} ${where}.`;
  if (!version) return { title };
  const background = version === "light" ? "dark" : "light";
  return {
    title,
    text: `${isOne ? "It's" : "They're"} on a ${background} background, so a ${version} version of yours shows best.`,
  };
};

const describeDone = ({ count, brandCount }, hard, isUnchecked) => {
  const all = `${count === 2 ? "Both" : `All ${count}`} logos are yours now.`;
  const [first] = hard;
  const background = first?.isOnDark ? "dark" : "light";
  const one = count === 2 ? "The other one" : "One of them";
  const problem =
    hard.length > 1
      ? `${hard.length} of them are hard to read.`
      : `${one} is hard to read on its ${background} background.`;
  const doubt = `We can't check ${one.toLowerCase()} from here. Its background is dark, so a light version works best.`;
  const done = [all, first ? problem : isUnchecked && doubt].filter(Boolean).join(" ");
  if (!brandCount) return done;
  return brandCount === 1
    ? `${done} The Acme logo left is a placeholder for another brand.`
    : `${done} The ${brandCount} Acme logos left are placeholders for other brands.`;
};

// pastLinks collects the pictures that this logo had. wanted is "light" or "dark" when
// people came here to put in that version. isHeld is true while this logo is hard to read
// itself, or nobody knows yet, findHard returns what is wrong with another one,
// and isUnchecked says whether one on a dark background can't be checked.
export const createLogoOffer = ({
  ref,
  email,
  isUsable,
  isHeld,
  findHard,
  isUnchecked,
  pastLinks,
  wanted,
  onReplace,
  onShow,
  onAddVersion,
}) => {
  const root = createElement("div", "offer logo-offer");
  root.hidden = true;
  root.setAttribute("role", "status");
  // The link that was just put in the other logos too.
  let copied = null;
  let done = null;
  let drawn = "";
  let shownCount = 0;

  const renderNote = (text) => {
    root.className = "offer logo-offer is-note";
    const note = createElement("p", "", text);
    note.tabIndex = -1;
    root.replaceChildren(note);
  };

  const replace = (offer) => {
    copied = email.getEdit(`${ref}:src`);
    done = offer;
    onReplace(offer.refs);
    // The button that was pressed is gone, so a keyboard user would lose their place.
    root.querySelector("[tabindex]")?.focus();
  };

  const renderOffer = (offer) => {
    const { refs, version } = offer;
    const { title, text } = describe(offer);
    const isOne = refs.length === 1;
    root.className = "offer logo-offer";
    const heading = createElement("p", "offer-title", title);
    heading.tabIndex = -1;
    const buttons = createElement("div", "offer-buttons");
    buttons.append(
      ...(version
        ? [
            createButton("action-button primary", `Add a ${version} one`, () =>
              onAddVersion(refs[0], version),
            ),
            createButton("action-button secondary", "Use this one", () => replace(offer)),
          ]
        : [
            createButton("action-button primary", `Replace ${isOne ? "it" : "them"} too`, () =>
              replace(offer),
            ),
            createButton("action-button secondary", isOne ? "Show it" : "Show them", () => {
              onShow(refs[shownCount % refs.length]);
              shownCount += 1;
            }),
          ]),
    );
    root.replaceChildren(heading, ...(text ? [createElement("p", "", text)] : []), buttons);
  };

  const sync = () => {
    const link = email.getEdit(`${ref}:src`);
    const isReady = Boolean(link) && isUsable(link) && !isHeld();
    if (isReady) pastLinks.add(link);
    const offer = isReady ? email.findOtherLogos(ref, pastLinks) : null;
    let note = "";
    if (!offer && link !== undefined && link === copied) {
      note = describeDone(
        done,
        done.refs.map(findHard).filter(Boolean),
        done.refs.some(isUnchecked),
      );
    } else if (wanted && link === undefined) {
      note = `Paste the address of a ${wanted} version of your logo here.`;
    }
    // Drawing the same box again would drop the focus of what is in it.
    const next = JSON.stringify([offer, note]);
    if (next === drawn) return;
    drawn = next;
    root.hidden = !offer && !note;
    if (offer) renderOffer(offer);
    else if (note) renderNote(note);
    else root.replaceChildren();
  };

  return { root, sync, wanted };
};
