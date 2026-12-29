import assert from "node:assert/strict";
import test from "node:test";

import { previewTemplates } from "../src/editor/preview-templates.js";
import { createSavedEdits, hasSavedEdits } from "../src/editor/saved-edits.js";
import { createEditedEmail } from "../src/email/edited-email.js";
import { templates } from "./templates.js";

const ID = "back-in-stock";
const KEY = `email-templates:edits:${ID}`;
const html = templates.get(`${ID}.html`);

const createStorage = () => {
  const items = new Map();
  return {
    items,
    isFull: false,
    getItem: (key) => items.get(key) ?? null,
    removeItem: (key) => items.delete(key),
    setItem(key, value) {
      if (this.isFull) throw new Error("Full");
      items.set(key, value);
    },
  };
};

// Opens the template in another tab, or again in the same one.
const openTab = (storage) => {
  const email = createEditedEmail(previewTemplates[ID]);
  const saved = createSavedEdits({ id: ID, email, getStorage: () => storage });
  saved.open(html);
  const setName = (name) => {
    email.setName(name);
    email.record({ name: "company name change" });
    saved.save();
  };
  return { email, saved, setName };
};

test("edits are back on the next visit, until a reset", () => {
  const storage = createStorage();
  const { email, saved, setName } = openTab(storage);
  assert.equal(email.getHtml(), html);
  setName("Lumen");
  assert.equal(hasSavedEdits(ID, () => storage), true);
  assert.equal(hasSavedEdits("price-drop", () => storage), false);

  const next = openTab(storage);
  assert.equal(next.email.name.to, "Lumen");
  assert.equal(next.email.lastStep(), null);

  email.reset();
  saved.save();
  assert.equal(hasSavedEdits(ID, () => storage), false);
  assert.equal(openTab(storage).email.getHtml(), html);
});

test("a tab takes over what another one saved, so its next save keeps that", () => {
  const storage = createStorage();
  const [first, second] = [openTab(storage), openTab(storage)];
  assert.equal(second.saved.takeNewer(), false);
  first.setName("Lumen");
  assert.equal(first.saved.takeNewer(), false);
  assert.equal(second.saved.takeNewer(), true);
  assert.equal(second.saved.takeNewer(), false);

  const [color] = second.email.colors;
  second.email.setColor(color, "#123456");
  second.saved.save();
  assert.equal(first.saved.takeNewer(), true);
  assert.equal(first.email.name.to, "Lumen");
  assert.equal(first.email.colors[0].to, "#123456");
  // An undo would delete what the other tab saved.
  assert.equal(first.email.lastStep(), null);

  second.email.reset();
  second.saved.save();
  assert.equal(first.saved.takeNewer(), true);
  assert.equal(first.email.getHtml(), html);
});

test("the size of a picture is saved, but never over newer edits", () => {
  const storage = createStorage();
  const [first, second] = [openTab(storage), openTab(storage)];
  const link = "https://logo.example/long.png";
  first.email.setLogo(link);
  first.email.record({ name: "logo change" });
  first.saved.save();
  first.email.setPictureSize(link, { width: 700, height: 100 });
  first.saved.saveDetails();
  assert.match(storage.items.get(KEY), /"width":700/);

  // This tab only opened what the first one saved, so that one saves the size.
  second.saved.takeNewer();
  const text = storage.items.get(KEY);
  second.email.setPictureSize(link, { width: 7, height: 1 });
  second.saved.saveDetails();
  assert.equal(storage.items.get(KEY), text);

  second.setName("Lumen");
  const newer = storage.items.get(KEY);
  first.email.setPictureSize(link, { width: 70, height: 10 });
  first.saved.saveDetails();
  assert.equal(storage.items.get(KEY), newer);
});

test("edits that can't be saved stay in their tab", () => {
  const storage = createStorage();
  const [first, second] = [openTab(storage), openTab(storage)];
  storage.isFull = true;
  first.setName("Lumen");
  assert.equal(first.saved.isSaved(), false);
  storage.isFull = false;
  second.setName("Nova");
  assert.equal(first.saved.takeNewer(), false);
  assert.equal(first.email.name.to, "Lumen");
  first.setName("Lumen Labs");
  assert.equal(first.saved.isSaved(), true);
});

test("a save that can't be read opens the original email", () => {
  for (const text of ["{", "null", '{"edits":3}', '{"html":"","edits":[],"layout":[]}']) {
    const storage = createStorage();
    storage.items.set(KEY, text);
    assert.equal(openTab(storage).email.getHtml(), html, text);
  }
});

test("a browser without storage still opens the email", () => {
  const email = createEditedEmail(previewTemplates[ID]);
  const getStorage = () => {
    throw new Error("Denied");
  };
  const saved = createSavedEdits({ id: ID, email, getStorage });
  saved.open(html);
  email.setName("Lumen");
  saved.save();
  assert.equal(saved.isSaved(), false);
  assert.equal(saved.takeNewer(), false);
  assert.equal(hasSavedEdits(ID, getStorage), false);
  assert.equal(email.name.to, "Lumen");
});

test("nothing is taken over before the email has loaded", () => {
  const storage = createStorage();
  const email = createEditedEmail(previewTemplates[ID]);
  const saved = createSavedEdits({ id: ID, email, getStorage: () => storage });
  openTab(storage).setName("Lumen");
  assert.equal(saved.takeNewer(), false);
  assert.equal(email.isLoaded(), false);
});

test("only a change to this template's edits is about them", () => {
  const { saved } = openTab(createStorage());
  assert.equal(saved.isAbout({ key: KEY }), true);
  assert.equal(saved.isAbout({ key: "email-templates:edits:price-drop" }), false);
  assert.equal(saved.isAbout({ key: null }), false);
});
