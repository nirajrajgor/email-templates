import assert from "node:assert/strict";
import test from "node:test";

import { createBrandMemory } from "../src/editor/brand-memory.js";

const createStorage = () => {
  const items = new Map();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
  };
};

const COLOR = "#111111";

// Opens an email, which starts with the name Acme and the color #111111.
const setUp = (storage = createStorage()) => {
  const open = (id, { name = "Acme", color = COLOR, hasLogo } = {}) => {
    const parts = {
      ...(name && { name: { from: name, to: name } }),
      ...(color && { color: { from: color, to: color } }),
      ...(hasLogo && { logo: { from: "", to: "" } }),
    };
    const memory = createBrandMemory({ id, getParts: () => parts, getStorage: () => storage });
    const set = (values) => {
      Object.entries(values).forEach(([key, value]) => (parts[key].to = value));
      memory.sync();
    };
    return { ...memory, set };
  };
  return { storage, open };
};

test("the next email offers the name and the color that were set last", () => {
  const { open } = setUp();
  assert.equal(open("a").findOffer(), null);
  open("a").set({ name: "Lumen", color: "#222222" });
  assert.deepEqual(open("b").findOffer(), { name: "Lumen", color: "#222222" });
  open("c").set({ name: "Nova" });
  // The color of the first brand doesn't belong to the second one.
  assert.deepEqual(open("b").findOffer(), { name: "Nova" });
});

test("only the first email with a brand counts as the first one", () => {
  const { open } = setUp();
  const first = open("a");
  assert.equal(first.isFirst(), false);
  first.set({ name: "Lumen" });
  assert.equal(first.isFirst(), true);
  assert.equal(open("b").isFirst(), false);
  open("b").set({ name: "Lumen" });
  assert.equal(first.isFirst(), false);
});

test("an email with its own name or logo gets no offer", () => {
  const { open } = setUp();
  open("a", { hasLogo: true }).set({ name: "Lumen", color: "#222222" });
  const named = open("b");
  named.set({ name: "Nova" });
  assert.equal(named.findOffer(), null);
  named.set({ name: "Acme" });
  const withLogo = open("c", { hasLogo: true });
  withLogo.set({ logo: "https://nova.example/logo.png" });
  assert.equal(withLogo.findOffer(), null);
});

test("an email with its own color can still use the rest of the brand", () => {
  const { open } = setUp();
  open("a").set({ name: "Lumen", color: "#222222" });
  const other = open("b");
  assert.equal(other.isAnswered(), false);
  other.set({ color: "#333333" });
  assert.equal(other.isAnswered(), true);
  assert.deepEqual(other.findOffer(), { name: "Lumen" });

  // There is nothing left to take over, as in the first email that got a brand color.
  other.set({ name: "Lumen" });
  assert.equal(other.findOffer(), null);
  const first = setUp().open("a");
  first.set({ color: "#222222" });
  assert.equal(first.findOffer(), null);
});

test("an email offers only what it has and what differs", () => {
  const { open } = setUp();
  open("a").set({ name: "Lumen", color: "#222222" });
  assert.deepEqual(open("b", { name: null }).findOffer(), { color: "#222222" });
  assert.deepEqual(open("c", { color: "#222222" }).findOffer(), { name: "Lumen" });
  assert.equal(open("d", { name: null, color: null }).findOffer(), null);
  assert.equal(open("e", { name: null, color: "#222222" }).findOffer(), null);
});

test("an email without a name keeps the name of the brand", () => {
  const { open } = setUp();
  open("a").set({ name: "Lumen", color: "#222222" });
  open("b", { name: null }).set({ color: "#333333" });
  assert.deepEqual(open("c").findOffer(), { name: "Lumen", color: "#333333" });
});

test("the rest of the brand stays when an email changes only a part of it", () => {
  const { open } = setUp();
  const brand = { name: "Lumen", color: "#222222" };
  open("a").set(brand);
  const other = open("b");
  other.set(brand);
  other.set({ color: COLOR });
  assert.deepEqual(open("c").findOffer(), brand);

  // Someone types the name by hand, one letter after another.
  const typed = open("d");
  ["L", "Lum", "Lumen"].forEach((name) => typed.set({ name }));
  assert.deepEqual(open("c").findOffer(), brand);

  open("e").set({ color: "#333333" });
  assert.deepEqual(open("c").findOffer(), { name: "Lumen", color: "#333333" });
});

test("a brand color that the email had already stays part of the brand", () => {
  const { open } = setUp();
  open("a").set({ name: "Lumen", color: "#222222" });
  open("b", { color: "#222222" }).set({ name: "Lumen" });
  assert.deepEqual(open("c").findOffer(), { name: "Lumen", color: "#222222" });
});

test("a reset takes back what was only tried", () => {
  const { open } = setUp();
  open("a").set({ name: "Lumen", color: "#222222" });
  const other = open("b");
  other.set({ color: "#ff00ff" });
  other.set({ color: COLOR });
  assert.deepEqual(other.findOffer(), { name: "Lumen", color: "#222222" });
});

test("another edit in an older email doesn't bring back its brand", () => {
  const { open } = setUp();
  const older = open("a");
  older.set({ name: "Lumen" });
  open("b").set({ name: "Nova" });
  older.sync();
  assert.deepEqual(open("c").findOffer(), { name: "Nova" });
});

test("a brand is declined in one email only, which can still use it", () => {
  const { open } = setUp();
  assert.equal(open("a").isAnswered(), false);
  open("a").set({ name: "Lumen" });
  open("b").decline();
  assert.equal(open("b").isAnswered(), true);
  assert.deepEqual(open("b").findOffer(), { name: "Lumen" });
  assert.equal(open("c").isAnswered(), false);

  // Another brand is a new offer.
  open("a").set({ name: "Nova" });
  assert.equal(open("b").isAnswered(), false);
  assert.deepEqual(open("b").findOffer(), { name: "Nova" });
});

test("storage that is off or can't be read offers nothing", () => {
  const off = () => {
    throw new Error("off");
  };
  const { open } = setUp({ getItem: off, setItem: off });
  open("a").set({ name: "Lumen" });
  assert.equal(open("b").findOffer(), null);

  ["{", "null", '{"brands":[null,{"id":"a","color":"red"},{"id":"a","name":5}]}'].forEach((saved) => {
    const { storage, open: openNext } = setUp();
    storage.setItem("email-templates:brand", saved);
    assert.equal(openNext("b").findOffer(), null);
    openNext("a").set({ name: "Lumen" });
    assert.deepEqual(openNext("b").findOffer(), { name: "Lumen" });
  });
});

test("a logo is offered to emails that have one", () => {
  const { open } = setUp();
  const logo = "https://lumen.example/white.png";
  open("a", { hasLogo: true }).set({ name: "Lumen", logo });
  const other = open("b", { hasLogo: true });
  assert.deepEqual(other.findOffer(), { name: "Lumen", logo });
  assert.deepEqual(open("c").findOffer(), { name: "Lumen" });

  // An email without a logo leaves it as it was.
  open("c").set({ name: "Lumen", color: "#222222" });
  assert.deepEqual(other.findOffer(), { name: "Lumen", color: "#222222", logo });

  // The logo of the first brand doesn't belong to the second one.
  open("d").set({ name: "Nova" });
  assert.deepEqual(other.findOffer(), { name: "Nova" });
});

test("a brand that was declined before there were logos stays declined", () => {
  const { storage, open } = setUp();
  const brands = [{ id: "a", name: "Lumen", color: "#222222" }];
  const declined = { b: '["Lumen","#222222"]' };
  storage.setItem("email-templates:brand", JSON.stringify({ brands, declined }));
  const email = open("b", { hasLogo: true });
  assert.equal(email.isAnswered(), true);
  open("a", { hasLogo: true }).set({ logo: "https://lumen.example/logo.png" });
  assert.equal(email.isAnswered(), false);
  assert.equal(email.findOffer().logo, "https://lumen.example/logo.png");
});
