import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import {
  applyEdits,
  findWrittenLink,
  getAttribute,
  isHidden,
  parseEmail,
  readText,
  sourceTag,
} from "../email-edits.js";
import {
  buildEmail,
  duplicateSection,
  findSection,
  findSections,
  moveSection,
  removeSection,
} from "../email-sections.js";
import { emailToText } from "../email-to-text.js";

const TEMPLATES = new URL("../templates/", import.meta.url);
const files = (await readdir(TEMPLATES)).filter((file) => file.endsWith(".html"));
const read = (id) => readFile(new URL(id, TEMPLATES), "utf8");
const squash = (text) => text.replace(/[^\p{L}\p{N}$%{}]+/gu, " ").trim();
// Avatars beside a name, and the color key of a chart.
const LEFT_OUT = ["MC", "DO", "This week", "Last week"];

const inBody = (html) => emailToText(`<body>${html}</body>`);
const inRow = (...cells) =>
  inBody(`<table><tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr></table>`);

test("the plain text has every text and placeholder that an email shows", async () => {
  for (const file of files) {
    const html = await read(file);
    const doc = parseEmail(html);
    const isShown = (node) =>
      !node || (!isHidden(doc, node) && isShown(doc.nodes[node.parent]));
    const text = emailToText(html);
    doc.nodes
      .filter((node) => node.isBody && isShown(node))
      .flatMap((node) => node.texts.map((range) => readText(doc, range)))
      .filter((shown) => !LEFT_OUT.includes(shown))
      .forEach((shown) => assert.ok(squash(text).includes(squash(shown)), `${shown} in ${file}`));
    for (const [placeholder] of html.matchAll(/\{\{[^}\n]+\}\}|\$\{[^}\n]+\}/g)) {
      assert.ok(text.includes(placeholder), `${placeholder} in ${file}`);
    }
    assert.doesNotMatch(text, /undefined|<\w|&\w+;| {2}|\n{3}/, file);
  }
});

test("edits, moves, duplicates and removals reach the plain text", async () => {
  const html = await read("weekly-report.html");
  const doc = parseEmail(html);
  const containers = findSections(doc);
  const idOf = (text) =>
    doc.nodes.find((node) => node.texts.some((range) => readText(doc, range) === text)).id;
  const [id, rowId] = ["Top pages", "/pricing"].map(idOf);
  const [section, row] = [id, rowId].map((at) => findSection(containers, new Map(), at));
  const edits = new Map([[`${id}:text0`, "Popular"], [`${rowId}~1:text0`, "/slow"]]);
  const textOf = (layout) => emailToText(buildEmail(html, edits, layout));
  assert.match(
    textOf(duplicateSection(new Map(), row, 1)),
    /Popular\n[\s\S]*\/pricing[^\n]*2,140 views\n[^\n]*\/slow[^\n]*2,140 views\n[^\n]*\/docs/,
  );
  assert.match(textOf(moveSection(new Map(), section, 1)), /To do[\s\S]*Popular\n/);
  assert.doesNotMatch(textOf(removeSection(new Map(), section)), /Popular|\/pricing/);
});

test("a changed link reaches the plain text of every template", async () => {
  for (const file of files) {
    const html = await read(file);
    const doc = parseEmail(html);
    // A picture without a description repeats the link beside it.
    const hasLabel = ({ id, last }) =>
      doc.nodes
        .slice(id, last + 1)
        .some((node) => node.texts.length || getAttribute(sourceTag(doc, node), "alt"));
    doc.nodes
      .filter((node) => node.isBody && node.tag === "a" && hasLabel(node))
      .forEach(({ id }) => {
        const link = "https://new.example/a";
        const text = emailToText(applyEdits(html, new Map([[`${id}:href`, link]])));
        assert.ok(text.includes(link), `${id} in ${file}`);
      });
  }
});

test("a duplicated button keeps its link when the original is removed", async () => {
  for (const file of files) {
    const html = await read(file);
    const doc = parseEmail(html);
    const written = findWrittenLink(doc);
    if (!written) continue;
    const containers = findSections(doc);
    const { id } = written.link;
    const layout = duplicateSection(new Map(), findSection(containers, new Map(), id), 1);
    const removed = removeSection(layout, findSection(containers, layout, id));
    const edits = new Map([[`${id}~1:href`, "https://new.example/a"]]);
    const text = emailToText(buildEmail(html, edits, removed));
    assert.ok(text.includes("https://new.example/a"), file);
    assert.ok(text.includes(written.text.source), file);
  }
});

test("a product keeps its link and its name when they are edited", () => {
  const product = (name, alt, price) =>
    `<a href="https://a.co/${price}"><img alt="${alt}"></a><p>${name}</p><p>$${price}</p>`;
  assert.equal(
    inRow(product("Rose candle", "Scented candle", 25), product("Mug", "", 14)),
    "Rose candle:\nhttps://a.co/25\n$25\n\nMug:\nhttps://a.co/14\n$14\n",
  );
});

test("a picture is left out when the link below it goes to the same place", () => {
  const picture = (address, alt) => `<p><a href="${address}"><img alt="${alt}"></a></p>`;
  const name = (address) => `<p><a href="${address}">Mug</a></p>`;
  assert.equal(inBody(picture("#", "Mug") + name("#")), "Mug:\n[add link]\n");
  assert.equal(
    inBody(picture("https://a.co", "Blue mug") + name("https://a.co")),
    "Mug:\nhttps://a.co\n",
  );
  assert.equal(
    inBody(picture("#", "Acme") + name("#")),
    "Acme:\n[add link]\n\nMug:\n[add link]\n",
  );
  assert.equal(
    inBody(picture("#", "Mug") + name("https://a.co")),
    "Mug:\n[add link]\n\nMug:\nhttps://a.co\n",
  );
});

test("links with their own names all stay when they share an address", () => {
  const link = (name) => `<a href="https://a.co">${name}</a>`;
  const image = (name) => link(`<img alt="${name}">`);
  const expected = "Manage preferences, Unsubscribe:\nhttps://a.co\n";
  const names = ["Manage preferences", "Unsubscribe"];
  assert.equal(inBody(`<p>${names.map(link).join(" · ")}</p>`), expected);
  assert.equal(inBody(`<p>${names.map(image).join(" ")}</p>`), expected);
  assert.equal(inRow(...names.map(link)), expected);
  assert.equal(
    inBody(names.map((name) => `<p>${image(name)}</p>`).join("")),
    "Manage preferences:\nhttps://a.co\n\nUnsubscribe:\nhttps://a.co\n",
  );
  assert.equal(inRow(image("Mug"), link("Mug")), "Mug:\nhttps://a.co\n");
  assert.equal(
    inBody(`<p>${link("Shop")} · ${link("Trails")} · <a href="https://b.co">Journal</a></p>`),
    "Shop, Trails: https://a.co\nJournal: https://b.co\n",
  );
});

test("a phone number keeps an address that is not a phone link", () => {
  const number = (address) => inBody(`<p><a href="${address}">+1 555 014 2290</a></p>`);
  assert.equal(number("tel:+15550142290"), "+1 555 014 2290\n");
  assert.equal(
    number("https://wa.me/15550142290"),
    "+1 555 014 2290:\nhttps://wa.me/15550142290\n",
  );
});

test("an old price that was emptied is left out", () => {
  assert.equal(inBody("<p><s>$129</s> $89</p>"), "$89 (was $129)\n");
  assert.equal(inBody("<p><s></s> $89</p>"), "$89\n");
  assert.equal(inBody("<p>$89 <s> </s></p>"), "$89\n");
});

test("a link that was emptied asks for one", () => {
  assert.equal(inBody(`<p><a href="">Confirm email</a></p>`), "Confirm email:\n[add link]\n");
  assert.equal(inBody(`<p>Go <a href=" ">here</a> now.</p>`), "Go here [add link] now.\n");
  assert.equal(inBody(`<p><a name="top">Top</a></p>`), "Top\n");
});

test("a link without a name is kept, unless another one has its address", () => {
  const icon = `<a href="https://a.co"><img alt=""></a>`;
  assert.equal(inBody(`<p>${icon}</p>`), "Link:\nhttps://a.co\n");
  assert.equal(inRow(icon, `<a href="https://a.co">Send</a>`), "Send:\nhttps://a.co\n");
  assert.equal(inBody(`<p><a href="https://a.co">https://a.co</a></p>`), "https://a.co\n");
});

test("the inbox preview comes first, and other hidden parts are left out", () => {
  assert.equal(
    inBody(
      `<div style="display: none">Preview&zwnj;&nbsp;</div><h1>Hi</h1>
      <!--[if mso]><p>Outlook</p><![endif]--><p aria-hidden="true">Key</p>
      <div style="display: none">More</div>`,
    ),
    "Preview\n\nHi\n",
  );
});

test("a link is on its own lines, or stays in its sentence", () => {
  assert.equal(inBody(`<p><a href="https://a.co/x?a=1&amp;b=2">Go</a></p>`), "Go:\nhttps://a.co/x?a=1&b=2\n");
  assert.equal(inBody(`<p><a href="#">Go</a></p>`), "Go:\n[add link]\n");
  assert.equal(
    inBody(`<p>Need help? <a href="https://a.co">Ask us</a>.</p>`),
    "Need help? Ask us (https://a.co).\n",
  );
  assert.equal(inBody(`<p>See your <a href="https://a.co/cart">cart</a></p>`), "See your cart (https://a.co/cart)\n");
  assert.equal(inBody(`<p>Call <a href="tel:+15550142290">(555) 014-2290</a></p>`), "Call (555) 014-2290\n");
  assert.equal(inBody(`<p>Write to <a href="mailto:a@a.co">a@a.co</a></p>`), "Write to a@a.co\n");
  assert.equal(
    inBody(`<p><a href="#">Terms</a> | <a href="{{ .URL }}">Privacy</a></p>`),
    "Terms: [add link]\nPrivacy: {{ .URL }}\n",
  );
  assert.equal(inBody(`<a href="#"><img src="x" alt="Twitter icon"></a>`), "Twitter:\n[add link]\n");
});

test("cells beside each other read as one line or one group", () => {
  assert.equal(inRow("Total", "$9.00"), "Total: $9.00\n");
  assert.equal(inRow("Pro", "<p>$48.00</p><p>per month</p>"), "Pro: $48.00 per month\n");
  assert.equal(inRow("Plan", "Seats", "Price"), "Plan | Seats | Price\n");
  assert.equal(
    inRow("<p>Signups</p><p>312</p><p>Up from 289</p>", "<p>Refunds</p><p>4</p>"),
    "Signups: 312, Up from 289\nRefunds: 4\n",
  );
  assert.equal(inRow("<p>12</p><p>projects</p>", "<p>4</p><p>members</p>"), "12 projects\n4 members\n");
  assert.equal(inRow("<p>Mug</p><p>Black</p>", "$18.00"), "Mug\nBlack\n$18.00\n");
  assert.equal(inRow("1", "Open the app"), "1. Open the app\n");
  assert.equal(inRow("MC", "<p>Maya Chen</p><p>Host</p>"), "Maya Chen\nHost\n");
  assert.equal(
    inRow("<p>Dec</p><p>10</p>", "<h1>Three emails</h1><p>11:00 AM</p>"),
    "Dec 10\n\nThree emails\n\n11:00 AM\n",
  );
});

test("a bar of a chart is read by its label", () => {
  const bar = (value, day, last) =>
    `<p>${value}</p><div role="img" aria-label="last week ${last}">&nbsp;</div><p>${day}</p>`;
  assert.equal(
    inRow(bar("1,180", "Mon", "1,090"), bar("820", "Sat", "700")),
    "Mon: 1,180, last week 1,090\nSat: 820, last week 700\n",
  );
});

test("the price to pay comes before the old one", () => {
  assert.equal(inBody("<p><s>$32</s> $25</p>"), "$25 (was $32)\n");
  assert.equal(inBody("<p><s>$32</s></p>"), "$32\n");
});
