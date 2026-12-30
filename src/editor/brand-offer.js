// The box at the top of the panel that offers the name, the logo and the color from
// another email. After "Not now", or with another color, it is one line, for someone who
// changes their mind. While the step is closed, its row in the list has a button for it.

import { afterPress } from "./after-press.js";
import { createBrandMemory } from "./brand-memory.js";
import { createLogoThumb } from "./logo-thumb.js";
import { createButton, createElement } from "./offer-box.js";
import { watchPresses } from "./stray-press.js";

const FIELDS = "#company-name input, #brand-colors input";

const listWords = (words) => words.join(", ").replace(/, ([^,]*)$/, " and $1");
const isWhole = (parts) => Object.values(parts).filter(Boolean).length > 1;
const PARTS = { name: "company name", logo: "logo", color: "color" };
const describeOnly = (parts) => PARTS[Object.keys(PARTS).find((key) => parts[key])];

export const initBrandOffer = ({ id, email, onUse }) => {
  const container = document.getElementById("brand-offer");
  const root = document.getElementById("step-brand");
  const rowButton = document.getElementById("use-brand");
  const savedNote = document.getElementById("brand-saved");
  const memory = createBrandMemory({ id, getParts: email.getBrandParts });
  // Logos that are not there anymore, so nobody can use them.
  const brokenLogos = new Set();
  // What was just chosen, until the next click in the email or another name, logo or color.
  let note = null;
  let shown = null;
  // The logo on offer, which the line has no room for.
  let logoImage = null;
  const isStray = watchPresses();

  const readParts = () => JSON.stringify(email.getBrandParts());

  const renderNote = () => {
    container.className = "offer is-note";
    const text = createElement("p", "", note.text);
    text.id = "brand-note";
    text.tabIndex = -1;
    container.replaceChildren(text);
  };

  const showNote = (text) => {
    note = { text, parts: readParts() };
    sync();
    // The button that was pressed is gone, so a keyboard user would lose their place.
    document.getElementById("brand-note").focus();
  };

  const use = (offer, { isFromRow = false } = {}) => {
    // With its size, the logo fits right away.
    const { naturalWidth: width, naturalHeight: height } = logoImage ?? {};
    onUse({ ...offer, logoSize: width && height ? { width, height } : null });
    // The row itself shows the brand then, but the button in it is gone.
    if (isFromRow) return root.querySelector(".step-head").focus({ preventScroll: true });
    const { name, logo, color } = offer;
    const parts = [name && "name", logo && "logo", color && "color"].filter(Boolean);
    showNote(
      isWhole(offer)
        ? `Your ${listWords(parts)} are in this email now.`
        : `Your ${describeOnly(offer)} is in this email now.`,
    );
  };

  const decline = (parts) => {
    // Someone who has typed another name or color since then needs no answer.
    if (parts === readParts()) memory.decline();
    sync();
    // The button that was pressed is gone. The one in the line must not get the focus, or
    // pressing Enter twice would use the brand.
    container.focus();
  };

  const createThumb = (logo) => {
    const thumb = createLogoThumb();
    // On the background that it would get here.
    thumb.sync({ src: logo, background: email.findLogos().logos[0].background });
    thumb.image.addEventListener("error", () => {
      brokenLogos.add(logo);
      sync();
    });
    return thumb;
  };

  const renderOffer = (offer, isAnswered) => {
    const parts = readParts();
    container.className = isAnswered ? "offer is-line" : "offer";
    const thumb = offer.logo ? createThumb(offer.logo) : null;
    logoImage = thumb?.image ?? null;
    const brand = createElement("p", "brand-offer-brand");
    if (thumb && !(isAnswered && offer.name)) brand.append(thumb.root);
    if (offer.color) {
      const swatch = createElement("span", "brand-offer-swatch");
      swatch.style.background = offer.color;
      brand.append(swatch);
    }
    if (offer.name) {
      const name = createElement("span", "brand-offer-name", offer.name);
      name.title = offer.name;
      brand.append(name);
    }
    if (offer.color && !(isAnswered && offer.name)) {
      brand.append(createElement("span", "brand-offer-color", offer.color));
    }

    const useOnly = offer.name ? "Use this name" : `Use my ${describeOnly(offer)}`;
    const useButton = createButton(
      isAnswered ? "text-button" : "action-button primary",
      isWhole(offer) ? "Use my brand" : useOnly,
      () => use(offer),
    );
    if (isAnswered) return container.replaceChildren(brand, useButton);

    const only = offer.color ? "brand color" : describeOnly(offer);
    const what = isWhole(offer) ? "brand" : only;
    const buttons = createElement("div", "offer-buttons");
    buttons.append(
      useButton,
      createButton("action-button secondary", "Not now", () => decline(parts)),
    );
    container.replaceChildren(
      createElement("p", "offer-title", `Use your ${what} here too?`),
      brand,
      buttons,
    );
  };

  // Someone who turned the offer down finds it in the step.
  const renderRow = (offer) => {
    rowButton.hidden = !offer;
    root.classList.toggle("has-offer", Boolean(offer));
    if (!offer) return rowButton.replaceChildren();
    const words = isWhole(offer) ? "my brand" : `my ${describeOnly(offer)}`;
    const label = createElement("span", "", `Use ${offer.name || words}`);
    const dot = createElement("i", "color-dot");
    dot.style.background = offer.color;
    rowButton.replaceChildren(...(offer.color ? [dot] : []), label);
    rowButton.title = label.textContent;
    rowButton.onclick = (event) => {
      if (!isStray(event)) use(offer, { isFromRow: true });
    };
  };

  const findOffer = () => {
    const { logo, ...rest } = memory.findOffer() ?? {};
    if (logo && !brokenLogos.has(logo)) return { ...rest, logo };
    return Object.keys(rest).length ? rest : null;
  };

  const sync = ({ isUndo = false } = {}) => {
    memory.sync();
    savedNote.hidden = !memory.isFirst();
    // The box is above these fields, so they would jump while someone types in them.
    if (!isUndo && document.activeElement?.matches(FIELDS)) return;
    const parts = readParts();
    if (note && note.parts !== parts) note = null;
    const offer = note ? null : findOffer();
    const isAnswered = memory.isAnswered();
    // Drawing the same box again would drop the focus of what is in it.
    const next = JSON.stringify([note?.text, offer, isAnswered, parts]);
    if (next === shown) return;
    shown = next;
    container.hidden = !note && !offer;
    if (note) renderNote();
    else if (offer) renderOffer(offer, isAnswered);
    else container.replaceChildren();
    renderRow(isAnswered ? null : offer);
  };

  document.getElementById("step-brand-body").addEventListener("focusout", (event) => {
    // The box would move the button below it that someone may be pressing. The field also
    // still has the focus during this event.
    if (event.target.matches(FIELDS)) afterPress(sync);
  });
  // Another tab can have a new brand.
  window.addEventListener("storage", () => sync());
  sync();

  return {
    sync,
    // Call this when someone took the brand out again. The offer is one line then.
    dismiss: () => {
      memory.decline();
      sync();
    },
    clearNote: () => {
      if (!note) return;
      note = null;
      sync();
    },
  };
};
