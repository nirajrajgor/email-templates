// The box at the top of the panel that offers the name, the logo and the color from
// another email.

import { createBrandMemory } from "./brand-memory.js";
import { createLogoThumb } from "./logo-thumb.js";
import { createButton, createElement } from "./offer-box.js";

const FIELDS = "#company-name input, #brand-colors input";

const listWords = (words) => words.join(", ").replace(/, ([^,]*)$/, " and $1");
const isWhole = (parts) => Object.values(parts).filter(Boolean).length > 1;
const PARTS = { name: "company name", logo: "logo", color: "color" };
const describeOnly = (parts) => PARTS[Object.keys(PARTS).find((key) => parts[key])];

export const initBrandOffer = ({ id, email, onUse }) => {
  const container = document.getElementById("brand-offer");
  const memory = createBrandMemory({ id, getParts: email.getBrandParts });
  // Logos that are not there anymore, so nobody can use them.
  const brokenLogos = new Set();
  // What was just chosen, until the next click in the email or another name, logo or color.
  let note = null;
  let shown = null;
  let isPointerDown = false;

  const readParts = () => JSON.stringify(email.getBrandParts());

  const renderNote = () => {
    container.className = "offer is-note";
    const text = createElement("p", "", note.text);
    text.id = "brand-note";
    text.tabIndex = -1;
    container.replaceChildren(text, ...(note.button ? [note.button] : []));
  };

  const showNote = (text, button) => {
    note = { text, button, parts: readParts() };
    sync();
    // The button that was pressed is gone, so a keyboard user would lose their place.
    document.getElementById("brand-note").focus();
  };

  const use = (offer) => {
    // With its size, the logo fits right away.
    const { naturalWidth: width, naturalHeight: height } =
      container.querySelector("img") ?? {};
    onUse({ ...offer, logoSize: width && height ? { width, height } : null });
    const { name, logo, color } = offer;
    const parts = [name && "name", logo && "logo", color && "color"].filter(Boolean);
    showNote(
      isWhole(offer)
        ? `Your ${listWords(parts)} are in this email now.`
        : `Your ${describeOnly(offer)} is in this email now.`,
    );
  };

  const forget = (name, what) => {
    memory.forget();
    showNote(`${name ?? `Your ${what}`} is forgotten, and your emails stay as they are. The next name, logo or color you set is remembered.`);
  };

  const decline = (offer, parts) => {
    // Someone who has typed another name or color since then needs no answer.
    if (parts !== readParts()) return sync();
    const name = memory.getName();
    const { from } = email.name;
    memory.decline();
    const own = listWords(["logo", "color"].filter((key) => offer[key]));
    const kept = [offer.name && from, own && `its own ${own}`].filter(Boolean).join(" and ");
    const what = isWhole(offer) ? "brand" : describeOnly(offer);
    showNote(
      `This email keeps ${kept}. Other emails will still ask.`,
      createButton("text-button", `Forget ${name ?? `this ${what}`}`, () => forget(name, what)),
    );
  };

  const renderOffer = (offer) => {
    const parts = readParts();
    container.className = "offer";
    const brand = createElement("p", "brand-offer-brand");
    if (offer.logo) {
      const thumb = createLogoThumb();
      // On the background that it would get here.
      thumb.sync({ src: offer.logo, background: email.findLogos().logos[0].background });
      thumb.image.addEventListener("error", () => {
        brokenLogos.add(offer.logo);
        sync();
      });
      brand.append(thumb.root);
    }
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
    if (offer.color) brand.append(createElement("span", "brand-offer-color", offer.color));

    const only = offer.color ? "brand color" : describeOnly(offer);
    const what = isWhole(offer) ? "brand" : only;
    const useOnly = offer.name ? "Use this name" : `Use my ${describeOnly(offer)}`;
    const buttons = createElement("div", "offer-buttons");
    buttons.append(
      createButton(
        "action-button primary",
        isWhole(offer) ? "Use my brand" : useOnly,
        () => use(offer),
      ),
      createButton("action-button secondary", "No thanks", () => decline(offer, parts)),
    );
    container.replaceChildren(
      createElement("p", "offer-title", `Use your ${what} here too?`),
      brand,
      buttons,
    );
  };

  const findOffer = () => {
    const { logo, ...rest } = memory.findOffer() ?? {};
    if (logo && !brokenLogos.has(logo)) return { ...rest, logo };
    return Object.keys(rest).length ? rest : null;
  };

  const sync = ({ isUndo = false } = {}) => {
    memory.sync();
    // The box is above these fields, so they would jump while someone types in them.
    if (!isUndo && document.activeElement?.matches(FIELDS)) return;
    const parts = readParts();
    if (note && note.parts !== parts) note = null;
    const offer = note ? null : findOffer();
    // Drawing the same box again would drop the focus of what is in it.
    const next = JSON.stringify([note?.text, offer, parts]);
    if (next === shown) return;
    shown = next;
    container.hidden = !note && !offer;
    if (note) renderNote();
    else if (offer) renderOffer(offer);
    else container.replaceChildren();
  };

  // A button below the box would move away between the press and the release.
  const syncAfterPress = () => {
    if (!isPointerDown) return sync();
    document.addEventListener("pointerup", () => setTimeout(sync), { once: true });
  };
  document.addEventListener("pointerdown", () => (isPointerDown = true), true);
  ["pointerup", "pointercancel"].forEach((type) =>
    document.addEventListener(type, () => (isPointerDown = false), true),
  );
  document.getElementById("email-settings").addEventListener("focusout", (event) => {
    // The field still has the focus during this event.
    if (event.target.matches(FIELDS)) setTimeout(syncAfterPress);
  });
  // Another tab can have a new brand.
  window.addEventListener("storage", () => sync());
  sync();

  return {
    sync,
    clearNote: () => {
      if (!note) return;
      note = null;
      sync();
    },
  };
};
