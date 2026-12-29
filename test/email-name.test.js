import assert from "node:assert/strict";
import test from "node:test";

import { createEditedEmail } from "../src/email/edited-email.js";
import { parseEmail, readText } from "../src/email/email-edits.js";
import { countName, findOldNames, renameHtml, renameText } from "../src/email/email-name.js";
import { previewTemplates } from "../src/editor/preview-templates.js";
import { templates } from "./templates.js";

const hasName = (text, name) => countName(text, name) > 0;

const open = (id) => {
  const html = templates.get(`${id}.html`);
  const email = createEditedEmail(previewTemplates[id]);
  email.load(html);
  const record = (name, key) => email.record({ name, key });
  // The texts that a person can see, by their key.
  const readTexts = () => {
    const doc = parseEmail(email.getHtml());
    return doc.nodes.flatMap(({ texts }) => texts.map((range) => readText(doc, range)));
  };
  const fieldOf = (text) => {
    const doc = parseEmail(html);
    const node = doc.nodes.find(({ texts }) =>
      texts.some((range) => readText(doc, range) === text),
    );
    const ref = String(node.id);
    return { ref, field: email.describe(ref).fields.find(({ kind }) => kind === "rich") };
  };
  return { html, email, record, readTexts, fieldOf };
};

test("only the whole name is changed, and capitals stay capitals", () => {
  const rename = (text, from = "Acme", to = "Lumen") => renameText(text, { from, to });
  assert.equal(rename("Acme's team, Acme. ACME (Acme)"), "Lumen's team, Lumen. LUMEN (Lumen)");
  const others = "acme.com Acme.com support@Acme.com @Acme Acme_gift Acmeology ACME40 Ácme";
  assert.equal(rename(others), others);
  assert.equal(rename("APPLEE and APPLEE40", "APPLEE"), "Lumen and APPLEE40");
  assert.equal(rename("Pressroom\n  Coffee", "Pressroom Coffee"), "Lumen");
  assert.equal(rename("Acme", "Acme", "$& $1"), "$& $1");
  assert.equal(rename("Is it A+B?", "A+B"), "Is it Lumen?");
});

test("a name can have any character", () => {
  const characters = Array.from({ length: 0x250 - 0x21 }, (_, index) =>
    String.fromCharCode(0x21 + index),
  );
  for (const character of [...characters, "\u2013", "\u2019", "\u{1F680}"]) {
    for (const name of [`T${character}Mobile`, `${character}Mobile`, `T${character}`]) {
      // This one is a path.
      if (name === "/Mobile") continue;
      assert.equal(hasName(`By ${name} Inc.`, name), true, name);
      assert.equal(renameText(`By ${name} Inc.`, { from: name, to: "Acme" }), "By Acme Inc.");
    }
  }
});

test("a name in an address is not changed", () => {
  const rename = (text) => renameText(text, { from: "Acme", to: "Blue Sky" });
  const addresses = [
    "https://portal.example.com/Acme/start",
    "(http://a.co/?from=Acme)",
    "a.co/Acme",
    "portal.example.com:8080/Acme/start",
    "localhost:3000/Acme",
    "10.0.0.1/Acme",
    "example.com?ref=Acme",
    "www.example.com#Acme",
    "help.Acme-billing.com",
    "Acme-support@example.com",
    "mailto:Acme-support@example.com",
    "/Acme/start",
    "{{ .SiteURL }}/Acme",
    "${url}/Acme",
  ];
  addresses.forEach((address) => {
    assert.equal(hasName(address, "Acme"), false, address);
    assert.equal(rename(`Acme: ${address} by Acme.`), `Blue Sky: ${address} by Blue Sky.`);
  });
  assert.equal(rename("Acme/Beta and Acme. Go"), "Blue Sky/Beta and Blue Sky. Go");
});

test("a name that is a web address is changed, but not inside a longer address", () => {
  const rename = (text) => renameText(text, { from: "acme.com", to: "Blue Sky" });
  ["https://acme.com/billing", "https://acme.com", "shop.acme.com", "acme.com/start", "me@acme.com"]
    .concat("{{ .SiteURL }}/acme.com", "acme.com?a=1", "acme.com:80/a", "acme.com-help@a.co")
    .forEach((address) => {
      assert.equal(rename(`acme.com: ${address} by acme.com.`), `Blue Sky: ${address} by Blue Sky.`);
    });
  assert.equal(rename("(acme.com) \"acme.com\", acme.com's"), "(Blue Sky) \"Blue Sky\", Blue Sky's");
  assert.equal(rename("acme.com\u2014news acme.com\u00AE acme.com?"), "Blue Sky\u2014news Blue Sky\u00AE Blue Sky?");
});

test("a name in an address stays too when only a part of the address is bold or a link", () => {
  const { html, email, fieldOf } = open("year-in-review");
  const { field } = fieldOf("Your highlights");
  const places = email.countNamePlaces();
  const rename = (from, runs) => {
    email.load(html);
    email.setName(from);
    email.setEdit(field, runs);
    const count = email.countNamePlaces() - places;
    email.setName("Blue Sky");
    return [count, email.getEdit(field.key)];
  };
  const addresses = [
    ["acme.com", [["https://"], ["acme.com", "bold"], ["/billing"]]],
    ["acme.com", [["https://"], ["acme.com", "link1"]]],
    ["Acme", [["https://a.co/"], ["Acme", "bold"], ["/start"]]],
    ["Acme", [["help@"], ["Acme", "bold"], [".com"]]],
    ["Acme", [["Acme", "bold"], ["ology"]]],
  ];
  addresses.forEach(([from, runs]) => assert.deepEqual(rename(from, runs), [0, runs]));
  assert.deepEqual(rename("Acme", [["By "], ["Acme", "bold"], [", at https://a.co/"], ["Acme", "bold"]]), [
    1,
    [["By "], ["Blue Sky", "bold"], [", at https://a.co/"], ["Acme", "bold"]],
  ]);
});

test("a new name changes every text of every template, and nothing else", () => {
  const withoutField = [];
  Object.keys(previewTemplates).forEach((id) => {
    const { html, email, readTexts } = open(id);
    const { from } = email.name;
    if (!email.hasName()) {
      withoutField.push(id);
      assert.ok(!readTexts().some((text) => hasName(text, from)), id);
      return;
    }
    const before = readTexts();
    const places = email.countNamePlaces();
    assert.equal(places, before.filter((text) => hasName(text, from)).length, id);

    email.setName("Lumen");
    const after = readTexts();
    assert.ok(!after.some((text) => hasName(text, from)), id);
    assert.equal(after.filter((text) => hasName(text, "Lumen")).length, places, id);
    assert.equal(after.length, before.length, id);
    assert.equal(email.countNamePlaces(), places, id);
    assert.equal(email.countChanges(), 1, id);
    // The element ids are positions, which the edits rely on.
    const tagsOf = (source) => parseEmail(source).nodes.map(({ tag }) => tag);
    assert.deepEqual(tagsOf(email.getHtml()), tagsOf(html), id);

    email.setName("");
    assert.equal(email.getHtml(), html, id);
  });
  // A new template that is listed here needs its companyName in preview-templates.js,
  // unless it says no name.
  assert.deepEqual(withoutField.sort(), [
    "abandoned-cart",
    "gift-decor",
    "product-confirmation",
    "shopping-deals",
    "supabase-confirm-signup",
    "supabase-email-otp",
    "supabase-invite-user",
    "supabase-magic-link",
    "supabase-reset-password",
  ]);
});

test("a name also changes image descriptions, Outlook buttons and messages in links", () => {
  const html = `<body><img src="https://a.co/acme.png" alt="acme"><!--[if mso]><v:roundrect href="#"><center style="color: #fff">Join Acme</center></v:roundrect><![endif]--><a href="#">Join Acme</a><a href="https://wa.me/?text=I%20like%20Acme%20a%20lot%3A%20https%3A%2F%2Facme.com">Send</a><a href="mailto:?subject=%2420%20off%20Acme&amp;body=Try%20Acme">Email</a></body>`;
  const name = { from: "Acme", to: 'Tom & "Jo\'s" `Co`' };
  const text = 'Tom &amp; "Jo\'s" &#96;Co&#96;';
  const link = "Tom%20%26%20%22Jo%27s%22%20%60Co%60";
  assert.equal(
    renameHtml(html, name),
    html
      .replace('alt="acme"', `alt="${text.replace(/"/g, "&quot;")}"`)
      .replace(/Join Acme/g, () => `Join ${text}`)
      .replace(/%20Acme/g, `%20${link}`),
  );
});

test("the logo and the addresses that keep the old name are found", () => {
  const find = (id) => {
    const { email } = open(id);
    email.setName("Lumen");
    return [...email.findOldNames()].sort();
  };
  assert.deepEqual(find("year-in-review"), []);
  assert.deepEqual(find("birthday"), ["logo"]);
  assert.deepEqual(find("referral"), ["logo", "web"]);
  assert.deepEqual(find("ecommerce-order"), ["email", "logo", "web"]);
  assert.deepEqual(find("welcome-onboarding"), ["email", "web"]);
  assert.deepEqual(find("waitlist-confirmation"), ["web"]);
  assert.deepEqual(find("promotional-offer"), ["code"]);
  // The logo is the texts TRAIL and FORGE.
  assert.deepEqual(find("product-promotion"), ["logo"]);

  const name = { from: "Acme" };
  const read = (text) => [...findOldNames(parseEmail(`<body><p>${text}</p></body>`), name)];
  assert.deepEqual(read("Go to portal.example.com/Acme/start"), ["web"]);
  assert.deepEqual(read("Follow https://social.example/@acme"), ["web"]);
  assert.deepEqual(read("Ask Acme-support@example.com"), ["email"]);
  assert.deepEqual(read("Go to https://a.co/<b>Acme</b>/start"), ["web"]);
  assert.deepEqual(read("Go to example.com, Acme fans."), []);
  assert.deepEqual([...findOldNames(parseEmail('<body><img src="https://a.co/lumen.png"></body>'), name)], []);
});

test("typing a name changes edited texts too, but only where they said the old one", () => {
  const { email, record, readTexts, fieldOf } = open("birthday");
  const { field } = fieldOf("You shared your birthday with Acme.");
  email.setEdit(field, [["A gift from Acme, for a good year."]]);
  record("text");
  // Each letter is a new name, and "A" is also a word of the edited text.
  ["A", "Au", "Aur", "Aura", "Aur", "Au", "A", "", "L", "Lumen"].forEach((name) => {
    email.setName(name);
    record("company name", "company name");
  });
  assert.ok(readTexts().includes("A gift from Lumen, for a good year."));
  assert.ok(readTexts().some((text) => text.startsWith("© 2026 Lumen Inc.")));

  email.undo();
  assert.ok(readTexts().includes("A gift from Acme, for a good year."));
  assert.equal(email.name.to, "Acme");
});

test("a text that already had the new name is no longer a change of its own", () => {
  const { html, email, fieldOf } = open("year-in-review");
  const { ref, field } = fieldOf("Milepost");
  email.setEdit(field, [["Lumen"]]);
  assert.equal(email.countNamePlaces(), 1);
  assert.equal(email.isNameElsewhere(field.key), true);
  email.setName("Lumen");
  assert.equal(email.countNamePlaces(), 2);
  assert.equal(email.countChanges(), 1);

  // A text can say something else than the rest.
  email.setEdit(email.describe(ref).fields[0], [["Orbit"]]);
  assert.equal(email.isNameElsewhere(field.key), false);
  email.setEdit(email.describe(ref).fields[0], [["Lumen Running"]]);
  assert.equal(email.isNameElsewhere(field.key), true);
  email.setName("Milepost");
  assert.equal(email.countNamePlaces(), 2);
  email.resetEdit(field.key);
  assert.equal(email.getHtml(), html);
});

test("a text that was changed to the new name by hand follows the next name", () => {
  const typeIn = (email, names) => names.forEach((name) => email.setName(name));
  const lumen = ["L", "Lu", "Lum", "Lume", "Lumen"];
  const nova = ["N", "No", "Nov", "Nova"];
  const ways = {
    "typed over": nova,
    "deleted at once": ["", ...nova],
    "deleted by letter": [...lumen.slice(0, -1).reverse(), "", ...nova],
    "typed over after a typo": ["Lumenx", "Lumen", ...nova],
    "deleted after a typo": ["Lumenx", ...lumen.toReversed(), "", ...nova],
  };
  Object.entries(ways).forEach(([way, names]) => {
    const { email, readTexts, fieldOf } = open("year-in-review");
    email.setEdit(fieldOf("Milepost").field, [["Lumen"]]);
    typeIn(email, [...lumen, ...names]);
    assert.ok(readTexts().includes("Nova"), way);
    assert.ok(!readTexts().some((text) => hasName(text, "Lumen")), way);
  });

  // Leaving the field ends the name too, so more letters are a new name.
  const { email, readTexts, fieldOf } = open("year-in-review");
  email.setEdit(fieldOf("Milepost").field, [["Lumen"]]);
  typeIn(email, lumen);
  email.settleName();
  typeIn(email, ["Lumen L", "Lumen Labs"]);
  assert.ok(readTexts().includes("Lumen Labs"));
});

test("a text with more than the name, or in capitals in the file, follows it too", () => {
  const follow = (id, text, edited, after) => {
    const { html, email, readTexts, fieldOf } = open(id);
    email.setEdit(fieldOf(text).field, [[edited]]);
    email.setName("Lumen");
    email.settleName();
    email.setName("Nova");
    assert.ok(readTexts().includes(after), after);
    email.load(html, JSON.parse(JSON.stringify(email.getSaved())));
    email.setName("Orbit");
    assert.ok(readTexts().includes(after.replace("Nova", "Orbit")), after);
  };
  follow("year-in-review", "Milepost", "Lumen Running Club", "Nova Running Club");
  follow("better-auth-magic-link", "ACME", "Lumen", "Nova");
});

test("a text that never had the name follows it once it says the new one", () => {
  const { html, email, readTexts, fieldOf } = open("year-in-review");
  email.setEdit(fieldOf("Your highlights").field, [["Welcome to Lumen"]]);
  email.setName("Lumen");
  const places = email.countNamePlaces();
  email.settleName();
  email.load(html, JSON.parse(JSON.stringify(email.getSaved())));
  email.setName("Nova");
  assert.ok(readTexts().includes("Welcome to Nova"));
  assert.equal(email.countNamePlaces(), places);

  // Two spaces are one in the email.
  email.setEdit(fieldOf("Your highlights").field, [["Welcome to Blue Sky"]]);
  ["Blue  Sky", "Nova"].forEach((name) => {
    email.setName(name);
    email.settleName();
  });
  assert.ok(readTexts().includes("Welcome to Nova"));

  // A name on the way to another one is not the new name yet.
  email.setEdit(fieldOf("Your highlights").field, [["The best year"]]);
  ["T", "Th", "The", "Theo", "The", "Th", "T", "", "N", "Nova"].forEach(email.setName);
  email.settleName();
  assert.ok(readTexts().includes("The best year"));
});

test("a name that is also a word never changes the words of an edited text", () => {
  const { html, email, readTexts, fieldOf } = open("birthday");
  email.setEdit(fieldOf("You shared your birthday with Acme.").field, [["The best of Acme, ACME."]]);
  const reopen = () => email.load(html, JSON.parse(JSON.stringify(email.getSaved())));
  const names = ["The", "best", "IBM", "a//b", "Booking.com/Travel", "/e/", "C++", "\u05D0", "of"];
  names.forEach((name) => {
    email.setName(name);
    email.settleName();
    reopen();
    assert.ok(readTexts().includes(`The best of ${name}, ${name.toUpperCase()}.`), name);
  });
  email.setName("");
  assert.ok(readTexts().includes("The best of Acme, ACME."));
});

test("a name that only has invisible characters or half an emoji is empty", () => {
  const { email, fieldOf } = open("better-auth-magic-link");
  email.setEdit(fieldOf("ACME").field, [["Hello"]]);
  [" \u200C ", "\uD83D"].forEach((name) => {
    email.setName(name);
    assert.equal(email.name.to, "Acme");
  });
});

test("a text that only has the start of the new name stays", () => {
  const { email, readTexts, fieldOf } = open("year-in-review");
  email.setEdit(fieldOf("Milepost").field, [["Blue"]]);
  ["B", "Bl", "Blu", "Blue", "Blue ", "Blue S", "Blue Sk", "Blue Sky"].forEach((name) =>
    email.setName(name),
  );
  assert.ok(readTexts().includes("Blue"));
  assert.ok(readTexts().some((text) => text.startsWith("Blue Sky, 240")));
});

test("the places are counted as the email shows them", () => {
  const { email, fieldOf } = open("birthday");
  const { ref, field } = fieldOf("You shared your birthday with Acme.");
  const total = email.countNamePlaces();
  const change = (action, at) => email.changeSection(action, email.findSection(at), at);
  const copy = change("duplicate", ref);
  const inSection = email.countNamePlaces() - total;
  assert.ok(inSection > 0);
  email.setName("Lumen");
  assert.equal(email.countNamePlaces(), total + inSection);
  assert.equal(email.isNameElsewhere(field.key.replace(ref, copy)), true);
  change("remove", ref);
  change("remove", copy);
  assert.equal(email.countNamePlaces(), total - inSection);
});

test("a name is saved, and an older save opens with the name of the file", () => {
  const { html, email } = open("birthday");
  email.setColor(email.colors[0], "#123456");
  email.setName("Lumen");
  const saved = JSON.parse(JSON.stringify(email.getSaved()));
  const later = open("birthday").email;
  later.load(html, saved);
  assert.equal(later.getHtml(), email.getHtml());
  assert.deepEqual(later.name, { from: "Acme", to: "Lumen" });

  const { name, ...older } = saved;
  later.load(html, older);
  assert.deepEqual(later.name, { from: "Acme", to: "Acme" });
  assert.match(later.getHtml(), /#123456/);

  later.setName("Lumen");
  later.reset();
  assert.equal(later.getHtml(), html);
});
