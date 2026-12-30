import assert from "node:assert/strict";
import test from "node:test";

import { previewTemplates } from "../src/editor/preview-templates.js";
import { createEditedEmail } from "../src/email/edited-email.js";
import { parseEmail } from "../src/email/email-edits.js";
import { findSections } from "../src/email/email-sections.js";
import { templates } from "./templates.js";

const open = (id, saved) => {
  const email = createEditedEmail(previewTemplates[id]);
  email.load(templates.get(`${id}.html`), saved);
  return email;
};
const toSaved = (email) => JSON.parse(JSON.stringify(email.getSaved()));
const IDS = Object.keys(previewTemplates);

const listElements = (email) => {
  const refs = [...email.getHtml({ withIds: true }).matchAll(/data-edit-id="([^"]+)"/g)];
  const elements = refs.map(([, ref]) => email.describe(ref)).filter(Boolean);
  return [...new Map(elements.map((element) => [element.id, element])).values()];
};
const VALUES = { rich: [["New words"]], color: "#123456", url: "https://new.example/a.png" };
const change = (email, field) => email.setEdit(field, VALUES[field.kind] ?? "New words");
const find = (email, pattern) => {
  const element = listElements(email).find(({ fields }) =>
    fields.some(({ kind, value }) => kind === "rich" && pattern.test(value.map(([text]) => text).join(""))),
  );
  return { ...element, text: element.fields.find(({ kind }) => kind === "rich") };
};
const act = (email, action, ref) => email.changeSection(action, email.findSection(ref), ref);
const list = (email) => email.listChanges().map(({ label, words, detail }) => `${label}: ${words || detail}`);
const take = (email, label) =>
  email.resetChange(email.listChanges().find((item) => item.label === label));

const listSections = (id) =>
  findSections(parseEmail(templates.get(`${id}.html`))).flatMap(({ items }) =>
    items.filter(({ kind, isBlock }) => kind === "section" || isBlock).map(({ first }) => String(first)),
  );

test("each field of each template is one change, and goes back to the exact file", () => {
  IDS.forEach((id) => {
    const email = open(id);
    listElements(email).forEach(({ fields }) =>
      fields.forEach((field) => {
        change(email, field);
        const changes = email.listChanges();
        assert.equal(changes.length, 1, `${field.key} in ${id}`);
        assert.ok(changes[0].label, `${field.key} in ${id}`);
        email.resetChange(changes[0]);
        assert.equal(email.getHtml(), templates.get(`${id}.html`), `${field.key} in ${id}`);
      }),
    );
  });
});

test("each change to a section goes back to the exact file", () => {
  IDS.forEach((id) => {
    const email = open(id);
    listSections(id).forEach((ref) =>
      ["remove", "duplicate", "up", "down"].forEach((action) => {
        if (!email.canChangeSection(action, email.findSection(ref))) return;
        act(email, action, ref);
        const changes = email.listChanges();
        assert.equal(changes.length, 1, `${action} ${ref} in ${id}`);
        email.resetChange(changes[0]);
        assert.equal(email.getHtml(), templates.get(`${id}.html`), `${action} ${ref} in ${id}`);
      }),
    );
  });
});

test("many changes to sections go back in any order, on a later visit too", () => {
  let seed = 7;
  const pick = (items) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return items[seed % items.length];
  };
  IDS.forEach((id) => {
    const refs = listSections(id);
    const first = open(id);
    for (let count = 0; count < 10; count += 1) {
      const ref = pick(refs);
      const action = pick(["remove", "remove", "duplicate", "up", "down"]);
      const section = first.findSection(ref);
      if (section && first.canChangeSection(action, section)) act(first, action, ref);
    }
    const email = open(id, toSaved(first));
    assert.equal(email.getHtml(), first.getHtml(), id);
    while (email.countChanges()) {
      const item = pick(email.listChanges());
      email.resetChange(item);
      assert.ok(!email.listChanges().some((other) => other.id === item.id), `${item.id} in ${id}`);
    }
    assert.equal(email.getHtml(), templates.get(`${id}.html`), id);
  });
});

test("the brand is one change, and goes without what was changed after it", () => {
  const email = open("replenishment-reminder");
  email.useBrand({ name: "Lumen", color: "#6d28d9", logo: "https://lumen.example/logo.png" });
  const heading = find(email, /Running low/);
  email.setEdit(heading.text, [["Lumen says hello"]]);
  assert.deepEqual(list(email), [
    "Your brand: Lumen name, logo and color",
    "Heading: Lumen says hello",
  ]);

  const later = open("replenishment-reminder", toSaved(email));
  assert.deepEqual(list(later), list(email));
  take(later, "Your brand");
  // The text goes on with the name of the email.
  assert.deepEqual(list(later), ["Heading: Acme says hello"]);
  assert.doesNotMatch(later.getHtml(), /lumen|6d28d9/i);
  take(later, "Heading");
  assert.equal(later.getHtml(), templates.get("replenishment-reminder.html"));
});

test("a part of the brand that was changed by hand is a change of its own", () => {
  const email = open("replenishment-reminder");
  email.useBrand({ name: "Lumen", color: "#6d28d9", logo: "https://lumen.example/logo.png" });
  email.setColor(email.colors[0], "#0f766e");
  assert.deepEqual(list(email), ["Your brand: Lumen name and logo", "Brand color: #0f766e"]);
  take(email, "Your brand");
  assert.deepEqual(list(email), ["Brand color: #0f766e"]);

  // One part alone goes by its own name.
  email.reset();
  email.useBrand({ name: "Lumen", color: "#6d28d9" });
  email.setName("Other");
  assert.deepEqual(list(email), ["Company name: Other", "Brand color: #6d28d9"]);
});

test("a name, a color and a logo that people typed are changes of their own", () => {
  const email = open("replenishment-reminder");
  email.setName("Lumen");
  email.setColor(email.colors[0], "#6d28d9");
  email.setLogo("https://lumen.example/logo.png");
  assert.deepEqual(list(email), [
    "Company name: Lumen",
    "Logo: https://lumen.example/logo.png",
    "Brand color: #6d28d9",
  ]);
  take(email, "Logo");
  take(email, "Company name");
  assert.deepEqual(list(email), ["Brand color: #6d28d9"]);
});

test("a removed row comes back with its edits, on a later visit too", () => {
  const email = open("replenishment-reminder");
  const { id, text } = find(email, /Oat milk/);
  email.setEdit(text, [["Almond milk"]]);
  act(email, "remove", id);
  assert.deepEqual(list(email), ["Removed row: Almond milk"]);
  assert.doesNotMatch(email.getHtml(), /Almond/);
  const later = open("replenishment-reminder", toSaved(email));
  take(later, "Removed row");
  assert.deepEqual(list(later), ["Paragraph: Almond milk"]);
});

test("a removed row comes back in the place that it was moved to", () => {
  const email = open("replenishment-reminder");
  const { id } = find(email, /Paper filters/);
  act(email, "up", id);
  act(email, "up", id);
  const moved = email.getHtml();
  act(email, "remove", id);
  assert.deepEqual(list(email), ["Removed row: Paper filters"]);
  const later = open("replenishment-reminder", toSaved(email));
  take(later, "Removed row");
  assert.equal(later.getHtml(), moved);
  assert.deepEqual(list(later), ["Moved row: Paper filters"]);
  take(later, "Moved row");
  assert.equal(later.getHtml(), templates.get("replenishment-reminder.html"));
});

test("a removed row comes back in the file's order once the move is taken back", () => {
  const removeAfterMove = () => {
    const email = open("replenishment-reminder");
    act(email, "up", find(email, /Oat milk/).id);
    const moved = email.getHtml();
    act(email, "remove", find(email, /Paper filters/).id);
    return { email, moved };
  };
  const { email } = removeAfterMove();
  take(email, "Moved row");
  take(email, "Removed row");
  assert.equal(email.getHtml(), templates.get("replenishment-reminder.html"));

  const { email: other, moved } = removeAfterMove();
  take(other, "Removed row");
  assert.equal(other.getHtml(), moved);
});

test("a move goes by the name of the one that people moved", () => {
  const openNew = () => open("replenishment-reminder");
  const ref = (email, pattern) => find(email, pattern).id;
  // Either of the two that changed places can be the one that moved.
  [["up", /Oat milk/, "Oat milk, barista"], ["down", /Dark roast/, "Dark roast beans"]].forEach(
    ([action, pattern, name]) => {
      const email = openNew();
      act(email, action, ref(email, pattern));
      assert.deepEqual(list(email), [`Moved row: ${name}`]);
      assert.deepEqual(list(open("replenishment-reminder", toSaved(email))), [`Moved row: ${name}`]);
    },
  );
  // One that went back to its place is not named after the next move.
  const email = openNew();
  act(email, "down", ref(email, /Dark roast/));
  act(email, "up", ref(email, /Dark roast/));
  assert.deepEqual(list(email), []);
  act(email, "up", ref(email, /Oat milk/));
  assert.deepEqual(list(email), ["Moved row: Oat milk, barista"]);
  act(email, "up", ref(email, /Paper filters/));
  assert.deepEqual(list(email), ["Moved rows: Oat milk, barista\nPaper filters"]);
  act(email, "up", ref(email, /Paper filters/));
  assert.deepEqual(list(email), ["Moved rows: Paper filters\nOat milk, barista"]);

  // Without the row that it moved past, it is in its place, until that one is back.
  const other = openNew();
  act(other, "up", ref(other, /Paper filters/));
  act(other, "remove", ref(other, /Oat milk/));
  assert.deepEqual(list(other), ["Removed row: Oat milk, barista"]);
  take(other, "Removed row");
  assert.deepEqual(list(other), ["Moved row: Paper filters"]);
});

test("a product goes by its name, and not by its discount", () => {
  const email = open("shopping-deals");
  act(email, "remove", find(email, /25% OFF/).id);
  const [{ words }] = email.listChanges();
  assert.match(words, /Puma/);
});

test("a text that is empty now says so", () => {
  const email = open("replenishment-reminder");
  email.setEdit(find(email, /Running low/).text, []);
  assert.deepEqual(list(email), ["Heading: Empty text"]);
});

test("a duplicate takes its edits along, and can stand in for the original", () => {
  const email = open("replenishment-reminder");
  const { id } = find(email, /Oat milk/);
  const copy = act(email, "duplicate", id);
  email.setEdit(find(email, /Oat milk/).text, [["First"]]);
  const field = email.describe(copy).fields.find(({ kind }) => kind === "rich");
  email.setEdit(field, [["Second"]]);
  assert.deepEqual(list(email), ["Copied row: Second", "Paragraph: First"]);

  act(email, "remove", id);
  assert.deepEqual(list(email), ["Paragraph: Second"]);
  act(email, "remove", copy);
  assert.deepEqual(list(email), ["Removed row: Second"]);
  take(email, "Removed row");
  assert.deepEqual(list(email), ["Paragraph: Second"]);
});

test("the parts of a button are one change, and a link goes by its words", () => {
  const email = open("replenishment-reminder");
  const { fields } = find(email, /Reorder all/);
  fields.forEach((field) => change(email, field));
  assert.deepEqual(list(email), ["Button text, link and color: New words"]);
  email.reset();
  const { fields: others } = find(email, /Subscribe and save/);
  change(email, others.find(({ mark }) => mark !== undefined));
  assert.deepEqual(list(email), ["Link: Subscribe and save 10%"]);
});
