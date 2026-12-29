import assert from "node:assert/strict";
import test from "node:test";

import sharp from "sharp";

import { contrastOf, parseColor } from "../src/email/color.js";
import { createEditedEmail } from "../src/email/edited-email.js";
import { applyEdits, parseEmail } from "../src/email/email-edits.js";
import { previewTemplates } from "../src/editor/preview-templates.js";
import { checkReadability, findLoss, findReadableColor } from "../src/email/readability.js";
import { findMainElement, templates } from "./templates.js";

const PURPLE = "#6d28d9";
const BLACK = parseColor("#1d1d1d");
const WHITE = parseColor("#ffffff");
const LINK = "https://example.com/logo.png";

const open = (id, saved) => {
  const email = createEditedEmail(previewTemplates[id]);
  email.load(templates.get(`${id}.html`), saved);
  return email;
};
const ids = [...templates.keys()].map((file) => file.replace(".html", ""));
const findMain = (email, id) =>
  email.describe(String(findMainElement(templates.get(`${id}.html`)).id));
const find = (email, getPicture = () => undefined, after) =>
  email.checkReadability(getPicture, after).found;
const toPicture = async (input) => {
  const { data, info } = await sharp(input)
    .resize({ width: 200, withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8ClampedArray(data) };
};
const draw = (shapes) =>
  toPicture(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="50">${shapes}</svg>`),
  );
const dark = await toPicture("public/acme.png");
const light = await toPicture("public/acme_white.png");
const edit = (email, key, value) => {
  const [ref] = key.split(":");
  email.setEdit(email.describe(ref).fields.find((field) => field.key === key), value);
};
const findLogos = (email) =>
  [...email.getHtml({ withIds: true }).matchAll(/<img\b[^>]*\/acme(?:_white)?\.png[^>]*>/g)].map(
    ([tag]) => tag.match(/data-edit-id="([^"]+)"/)[1],
  );

test("an email that nobody changed has nothing that is hard to read", () => {
  ids.forEach((id) => {
    const email = open(id);
    assert.deepEqual(find(email, () => dark), [], id);
    // A change that has nothing to do with colors finds nothing either.
    const text = findMain(email, id).fields[0];
    email.setEdit(text, text.kind === "rich" ? [["Hello"]] : "Hello");
    assert.deepEqual(find(email), [], id);
  });
});

test("a brand color warns about the texts that it hides, and one fix covers them all", () => {
  const email = open("shopping-deals");
  email.setColor(email.colors[0], PURPLE);
  const found = find(email);
  assert.deepEqual(
    found.map(({ ref }) => email.describe(ref).fields[0].value.map(([text]) => text).join("")),
    ["40%", "15% OFF", "25% OFF", "20% OFF", "30% OFF"],
  );
  assert.ok(found.every(({ kind, fixes }) => kind === "text" && fixes[0].tone === "lighter"));
  email.fixColors(found.flatMap(({ fixes }) => fixes));
  assert.deepEqual(find(email), []);
  assert.equal(email.colors[0].to, PURPLE);
});

test("every fix can be made in the panel, and leaves nothing hard to read", () => {
  let count = 0;
  ids.forEach((id) => {
    [PURPLE, "#111827", "#facc15", "#25d366"].forEach((color) => {
      const email = open(id);
      if (!email.colors.length) return;
      email.setColor(email.colors[0], color);
      const found = find(email);
      found.forEach(({ ref, fixes }) => {
        const keys = email.describe(ref).fields.map(({ key }) => key);
        assert.ok(fixes.length && fixes.every(({ key }) => keys.includes(key)), `${id} ${ref}`);
      });
      email.fixColors(found.flatMap(({ fixes }) => fixes));
      assert.deepEqual(find(email), [], `${id} ${color}`);
      count += found.length;
    });
  });
  assert.ok(count > 100);
});

test("a color or a background that people set themselves counts too", () => {
  const email = open("supabase-confirm-signup");
  const ref = findMain(email, "supabase-confirm-signup").id;
  edit(email, `${ref}:color`, "#eeeeee");
  assert.deepEqual(find(email).map(({ key }) => key), [`${ref}:color`]);
  email.resetEdit(`${ref}:color`);
  assert.deepEqual(find(email), []);
});

test("a text that is all bold or all a link now is still found, and its fix works", () => {
  const wholes = [["bold"], ["link1"], ["link1", "bold"]];
  let count = 0;
  ids.forEach((id) => {
    wholes.forEach((marks) => {
      const email = open(id);
      const refs = Object.keys(parseEmail(templates.get(`${id}.html`)).nodes).filter(
        (ref) => email.describe(ref)?.id === ref,
      );
      refs.forEach((ref) => {
        const { fields } = email.describe(ref);
        const text = fields.find(({ kind }) => kind === "rich");
        if (!text || (marks.includes("link1") ? !text.canLink : !text.canBold)) return;
        email.setEdit(text, [[text.value.map(([characters]) => characters).join(""), ...marks]]);
      });
      // Bold words in a link have the color of the link.
      const isColor = marks.length > 1 ? /:(?:color|linkColor)$/ : /:(?:color|boldColor|linkColor)$/;
      const colors = refs
        .flatMap((ref) => email.describe(ref).fields)
        .filter(({ key }) => isColor.test(key));
      colors.forEach((field) => email.setEdit(field, "#ffffff"));
      const found = find(email);
      found.forEach(({ ref, fixes }) => {
        const keys = email.describe(ref).fields.map(({ key }) => key);
        assert.ok(fixes.every(({ key }) => keys.includes(key)), `${id} ${ref} ${marks}`);
      });
      email.fixColors(found.flatMap(({ fixes }) => fixes));
      assert.deepEqual(find(email), [], `${id} ${marks}`);
      count += found.length;
    });
  });
  assert.ok(count > 100);
});

test("the list goes on after the selected element, also in a duplicate", () => {
  const email = open("shopping-deals");
  email.setColor(email.colors[0], PURPLE);
  const [first, second] = find(email).map(({ ref }) => ref);
  assert.equal(find(email, undefined, first)[0].ref, second);
  assert.equal(find(email, undefined, first).at(-1).ref, first);
  email.changeSection("duplicate", email.findSection(first), first);
  assert.ok(find(email).some(({ ref }) => ref === `${first}~1`));
});

test("a dark logo on a dark background is hard to read, and a light one is not", () => {
  const email = open("shopping-deals");
  const [ref] = findLogos(email);
  edit(email, `${ref}:src`, LINK);
  const pictures = (logo) => (link) => (link === LINK ? logo : undefined);
  assert.deepEqual(
    find(email, pictures(dark)).map(({ kind, key, isDark, isOnDark }) => ({ kind, key, isDark, isOnDark })),
    [{ kind: "logo", key: `${ref}:src`, isDark: true, isOnDark: true }],
  );
  assert.deepEqual(find(email, pictures(light)), []);
  const unchecked = { key: `${ref}:src`, isOnDark: true };
  assert.deepEqual(email.checkReadability(pictures(null)).unchecked, [
    { ...unchecked, isBlocked: true },
  ]);
  assert.deepEqual(email.checkReadability(pictures(undefined)).unchecked, [
    { ...unchecked, isBlocked: false },
  ]);
});

test("Gift Card has one logo on white and one on dark, so a dark one is hard to read once", () => {
  const email = open("gift-card");
  const refs = findLogos(email);
  refs.forEach((ref) => edit(email, `${ref}:src`, LINK));
  assert.deepEqual(find(email, () => dark).map(({ ref }) => ref), [refs[1]]);
  assert.deepEqual(find(email, () => light).map(({ ref }) => ref), [refs[0]]);
});

test("a mark that shows does not make up for a name that disappears", async () => {
  const mark = '<rect width="40" height="50" fill="#0d9488"/>';
  const name = (color) => `<rect x="60" y="10" width="140" height="30" fill="${color}"/>`;
  assert.ok(findLoss(await draw(mark + name("#111827")), BLACK).share > 0.5);
  assert.ok(findLoss(await draw(mark + name("#ffffff")), BLACK).share < 0.1);
  assert.ok(findLoss(await draw(name("#facc15")), WHITE).share > 0.9);
  // A logo in a box of its own shows anywhere.
  const box = '<rect width="200" height="50" fill="#ffffff"/>';
  assert.equal(findLoss(await draw(box + name("#111827")), WHITE).share, 0);
});

test("a readable color is a near shade, or dark or white for a gray", () => {
  const fix = (color, backdrop) => findReadableColor(parseColor(color), [parseColor(backdrop)]);
  assert.equal(fix("#ffffff", "#facc15").tone, "dark");
  assert.equal(fix("#1f1f1f", "#111827").tone, "white");
  assert.equal(fix(PURPLE, "#1d1d1d").tone, "lighter");
  assert.equal(fix("#facc15", "#ffffff").tone, "darker");
  assert.ok(contrastOf(parseColor(fix("#facc15", "#ffffff").value), WHITE) >= 4.5);
});

test("a glow in the corner of a background says nothing about the rest of it", () => {
  const read = (color) => {
    const email = open("promotional-offer");
    email.setColor(email.colors[0], color);
    const texts = find(email).map(({ ref }) => JSON.stringify(email.describe(ref).fields[0].value));
    return (text) => texts.some((value) => value.includes(text));
  };
  const isHardInYellow = read("#facc15");
  assert.ok(!isHardInYellow("Our Features"));
  assert.ok(!isHardInYellow("150+"));
  const isHardInBlack = read("#111827");
  ["150+", "#1", ">1m", "100%", "APPLEE40"].forEach((text) => assert.ok(isHardInBlack(text), text));
});

test("a fixed text follows the next brand color, also after a visit and in a duplicate", () => {
  let email = open("shopping-deals");
  const fixAll = () => email.fixColors(find(email).flatMap(({ fixes }) => fixes));
  const [brand] = email.colors;
  email.setColor(brand, PURPLE);
  const [{ ref, key }] = find(email);
  fixAll();
  assert.ok(email.isEdited(key));
  email.changeSection("duplicate", email.findSection(ref), ref);
  assert.ok(email.isEdited(`${ref}~1:color`));

  email = open("shopping-deals", JSON.parse(JSON.stringify(email.getSaved())));
  email.setColor(email.colors[0], brand.from);
  assert.ok(!email.isEdited(key));
  assert.ok(!email.isEdited(`${ref}~1:color`));
  assert.deepEqual(find(email), []);

  // A color that people chose themselves stays theirs.
  edit(email, key, "#222222");
  fixAll();
  email.setColor(email.colors[0], PURPLE);
  assert.ok(email.isEdited(key));
});

test("no template starts with a text that is hard to read", () => {
  templates.forEach((html, file) => {
    // Compared with nothing, every text counts. Logos can't be without their file.
    const { found } = checkReadability({
      doc: parseEmail(applyEdits(html.replaceAll("<img", "<hr"), new Map(), { withIds: true })),
      fileDoc: parseEmail("<body></body>"),
      getPicture: () => undefined,
    });
    assert.deepEqual(found.map(({ key }) => key), [], file);
  });
});
