// The field that changes the company name everywhere in the email.

import { createFieldHead } from "./customizer.js";

const PLACES = { logo: "the logo", code: "the promo code", web: "web addresses", email: "email addresses" };

// logos are those of the company, which can have new pictures already.
const listOldNames = (found, name, logos) => {
  const left = logos.filter(({ link }) => link === undefined).length;
  const names = { ...PLACES, ...(left < logos.length && { logo: "one of the logos" }) };
  const places = Object.keys(PLACES).filter(
    (key) => found.has(key) && (key !== "logo" || !logos.length || left),
  );
  if (!places.length) return "";
  const list = places.map((key) => names[key]).join(", ").replace(/, ([^,]*)$/, " and $1");
  const verb = places.length === 1 && PLACES[places[0]].startsWith("the") ? "says" : "say";
  return ` ${list[0].toUpperCase()}${list.slice(1)} still ${verb} ${name}.`;
};

export const initCompanyName = ({ email, onChange }) => {
  const container = document.getElementById("company-name");
  const input = document.createElement("input");
  input.type = "text";
  input.id = "company-name-input";
  input.setAttribute("aria-describedby", "company-name-note");
  const note = document.createElement("p");
  note.className = "field-note";
  note.id = "company-name-note";

  const setName = (value, { name = "change", key } = {}) => {
    email.setName(value);
    onChange({ name: `company name ${name}`, key });
  };
  const { head, text, reset } = createFieldHead({
    tag: "label",
    label: "Company name",
    onReset: ({ isKeyboard }) => {
      input.value = email.name.from;
      setName(email.name.from, { name: "reset" });
      if (isKeyboard) input.focus();
    },
  });
  text.htmlFor = input.id;

  input.addEventListener("input", () => setName(input.value, { key: "company name" }));
  // The email never shows an empty name, so the field doesn't stay empty either.
  input.addEventListener("blur", () => {
    input.value = email.name.to;
    email.settleName();
    sync();
  });

  const describe = () => {
    const { from, to } = email.name;
    const count = email.countNamePlaces();
    if (!count) return "The email has no company name left to change.";
    if (!input.value.trim()) return `While this is empty, the email says ${from}.`;
    const places = `${count} ${count === 1 ? "place" : "places"}`;
    if (from === to) return `Used in ${places} in this email.`;
    return `Changed in ${places}.${listOldNames(email.findOldNames(), from, email.findLogos().logos)}`;
  };

  // Sections and texts with the name in them can change too.
  const sync = () => {
    container.hidden = !email.hasName();
    if (container.hidden) return;
    note.textContent = describe();
    reset.hidden = email.name.from === email.name.to;
  };

  const field = document.createElement("div");
  field.className = "field";
  field.append(head, input, note);
  container.append(field);

  // Shows the current name after an undo or a reset changed it.
  const refresh = () => {
    input.placeholder = email.name.from;
    input.value = email.name.to;
    sync();
  };
  refresh();

  return {
    sync,
    refresh,
    focus: () => {
      input.focus();
      // Typing then replaces the old name.
      input.select();
      container.scrollIntoView({ block: "nearest" });
    },
  };
};
