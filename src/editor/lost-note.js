// The box under a field that lost the placeholder for a code or a link, with a way to put
// it back.

import { createButton, createElement } from "./offer-box.js";

// Keeps a placeholder with spaces in it on one line.
const joinWords = (text) => text.replace(/ /g, "\u00a0");

export const createLostNote = ({ onRestore }) => {
  const root = createElement("div", "offer lost-note");
  root.hidden = true;
  root.setAttribute("role", "status");
  let drawn = "";

  const render = ({ placeholder, kind, isFilled }) => {
    const shown = joinWords(placeholder);
    const sender = placeholder.startsWith("{{") ? "Supabase" : "Your app";
    const buttons = createElement("div", "offer-buttons");
    buttons.append(createButton("action-button primary", `Put ${shown} back`, onRestore));
    root.append(
      createElement(
        "p",
        "offer-title",
        isFilled ? `Everyone would get this same ${kind}.` : `The real ${kind} is missing here.`,
      ),
      createElement("p", "", `${sender} puts the real ${kind} where ${shown} was.`),
      buttons,
    );
  };

  return {
    root,
    // lost is what findLostPlaceholder returned. text is what to say when that is null.
    sync: ({ lost, text }) => {
      // Drawing the same box again would drop the focus of the button in it.
      const next = JSON.stringify([lost, text]);
      if (next === drawn) return;
      drawn = next;
      root.hidden = !lost && !text;
      root.classList.toggle("is-warning", Boolean(lost));
      root.classList.toggle("is-note", !lost);
      root.replaceChildren();
      if (lost) render(lost);
      else if (text) {
        const note = createElement("p", "", text);
        note.tabIndex = -1;
        root.append(note);
      }
    },
  };
};
