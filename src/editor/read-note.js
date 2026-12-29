// The box under a color or a logo that is hard to read, with a way to fix it.

import { createButton, createElement } from "./offer-box.js";

const TONES = {
  lighter: "A lighter shade works better.",
  darker: "A darker shade works better.",
  white: "White text works better.",
  dark: "Dark text works better.",
};

const NOUNS = {
  text: ["piece of text", "pieces of text"],
  logo: ["logo", "logos"],
  other: ["thing", "things"],
};

export const countHardToRead = (found) => {
  const kinds = new Set(found.map(({ kind }) => kind));
  const [one, more] = NOUNS[kinds.size === 1 ? [...kinds][0] : "other"];
  return found.length === 1
    ? `1 ${one} is hard to read`
    : `${found.length} ${more} are hard to read`;
};

const describeLogo = ({ isDark, isOnDark }) => {
  if (isDark !== isOnDark) {
    return "Its color is too close to the background. Paste the address of another version.";
  }
  const [color, other] = isDark ? ["dark", "light"] : ["light", "dark"];
  return `It's ${color}, and so is the background. Paste the address of a ${other} version.`;
};

// onFix gets the items to fix, and onNext goes to the next one.
export const createReadNote = ({ key, onFix, onNext }) => {
  const root = createElement("div", "offer read-note");
  root.hidden = true;
  root.setAttribute("role", "status");
  let drawn = "";

  const renderText = (item, found) => {
    const fix = item.fixes.find((other) => other.key === key);
    const advice = createElement("p", "read-advice");
    const swatch = createElement("span", "brand-offer-swatch");
    swatch.style.background = fix.value;
    advice.append(swatch, TONES[fix.tone]);

    const texts = found.filter(({ kind }) => kind === "text");
    const buttons = createElement("div", "offer-buttons");
    if (texts.length > 1) {
      const all = texts.length === 2 ? "both" : `all ${texts.length}`;
      buttons.append(
        createButton("action-button primary", `Fix ${all} texts`, () => onFix(texts)),
        createButton("action-button secondary", "Fix this one", () => onFix([item])),
      );
    } else {
      buttons.append(createButton("action-button primary", "Fix it", () => onFix([item])));
    }
    root.append(advice, buttons);
  };

  const render = ({ item, found, text }) => {
    root.replaceChildren();
    root.className = `offer read-note ${item ? "is-warning" : "is-note"}`;
    if (item) {
      root.append(createElement("p", "offer-title", `This ${item.kind} is hard to read here.`));
      if (item.kind === "logo") root.append(createElement("p", "", describeLogo(item)));
      else renderText(item, found);
      return;
    }
    const note = createElement("p", "", text);
    note.tabIndex = -1;
    root.append(note);
    if (found.length) root.append(createButton("text-button", `Next ${found[0].kind}`, onNext));
  };

  return {
    root,
    // item is what checkReadability found for this field, if anything, and found all of
    // it. text is what to say when there is no item.
    sync: (state) => {
      const { item, found, text } = state;
      // Drawing the same box again would drop the focus of what is in it.
      const next = JSON.stringify([item, item?.kind !== "logo" && found.length, text]);
      if (next === drawn) return;
      drawn = next;
      root.hidden = !item && !text;
      if (root.hidden) root.replaceChildren();
      else render(state);
    },
    focus: () => root.querySelector("button, [tabindex]")?.focus(),
  };
};
