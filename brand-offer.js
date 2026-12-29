// The box at the top of the panel that offers the name and the color from another email.

import { createBrandMemory } from "./brand-memory.js";

const FIELDS = "#company-name input, #brand-colors input";

const createElement = (tag, className, text = "") => {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
};

const createButton = (className, text, onClick) => {
  const button = createElement("button", className, text);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
};

const pick = ({ name, color }, both, onlyName, onlyColor) => {
  if (name && color) return both;
  return name ? onlyName : onlyColor;
};

export const initBrandOffer = ({ id, email, onUse }) => {
  const container = document.getElementById("brand-offer");
  const memory = createBrandMemory({ id, getParts: email.getBrandParts });
  // What was just chosen, until the next click in the email or another name or color.
  let note = null;
  let shown = null;
  let isPointerDown = false;

  const readParts = () => JSON.stringify(email.getBrandParts());

  const renderNote = () => {
    container.className = "brand-offer is-note";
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
    onUse(offer);
    showNote(
      pick(
        offer,
        "Your name and color are in this email now.",
        "Your company name is in this email now.",
        "Your color is in this email now.",
      ),
    );
  };

  const forget = (name) => {
    memory.forget();
    showNote(`${name ?? "Your color"} is forgotten, and your emails stay as they are. The next name or color you set is remembered.`);
  };

  const decline = (offer, parts) => {
    // Someone who has typed another name or color since then needs no answer.
    if (parts !== readParts()) return sync();
    const name = memory.getName();
    const { from } = email.name;
    memory.decline();
    const kept = pick(offer, `${from} and its own color`, from, "its own color");
    showNote(
      `This email keeps ${kept}. Other emails will still ask.`,
      createButton("text-button", `Forget ${name ?? "this color"}`, () => forget(name)),
    );
  };

  const renderOffer = (offer) => {
    const parts = readParts();
    container.className = "brand-offer";
    const brand = createElement("p", "brand-offer-brand");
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

    const what = pick(offer, "brand", "company name", "brand color");
    const buttons = createElement("div", "brand-offer-buttons");
    buttons.append(
      createButton(
        "action-button primary",
        pick(offer, "Use my brand", "Use this name", "Use my color"),
        () => use(offer),
      ),
      createButton("action-button secondary", "No thanks", () => decline(offer, parts)),
    );
    container.replaceChildren(
      createElement("p", "brand-offer-title", `Use your ${what} here too?`),
      brand,
      buttons,
    );
  };

  const sync = () => {
    memory.sync();
    // The box is above these fields, so they would jump while someone types in them.
    if (document.activeElement?.matches(FIELDS)) return;
    const parts = readParts();
    if (note && note.parts !== parts) note = null;
    const offer = note ? null : memory.findOffer();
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
  window.addEventListener("storage", sync);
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
