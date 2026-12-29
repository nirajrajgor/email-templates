import assert from "node:assert/strict";
import test from "node:test";

import { describeElement, parseEmail } from "../src/email/email-edits.js";
import { findLostPlaceholder } from "../src/email/placeholders.js";
import { templates } from "./templates.js";

const find = (source, value) => {
  const lost = findLostPlaceholder(source, value);
  return lost && [lost.kind, lost.isFilled];
};

test("a code or a link that was typed over is found", () => {
  assert.deepEqual(find("{{ .Token }}", "123456"), ["code", true]);
  assert.deepEqual(find([["${otp}"]], [["12"], ["34", "b"]]), ["code", true]);
  assert.deepEqual(find("{{ .Token }}", "Your code"), ["code", false]);
  assert.deepEqual(find("{{ .Token }}", " "), ["code", false]);
  assert.deepEqual(find("{{ .Token }}", "{{ .Token }"), ["code", false]);
  assert.deepEqual(find("${url}", "https://a.example/confirm"), ["link", true]);
  assert.deepEqual(find("${inviteLink}", ""), ["link", false]);
});

test("a text with a placeholder in it, the same one or another, has lost nothing", () => {
  assert.equal(find("{{ .Token }}", [["Your code: "], ["{{ .Token }}", "b"]]), null);
  assert.equal(find("{{ .Token }}", "{{.Token}}"), null);
  assert.equal(find("${otp}", "${user.code}"), null);
  const link = "{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email";
  assert.equal(find("{{ .ConfirmationURL }}", link), null);
});

test("names, email addresses and the address of the site can be typed over", () => {
  assert.equal(find("{{ .SiteURL }}", "https://a.example"), null);
  assert.equal(find("${inviterName}", "Dana"), null);
  assert.equal(find("482913", "123456"), null);
});

test("each Supabase and Better Auth email that has a code or a link has it checked", () => {
  const checked = [...templates]
    .map(([file, html]) => {
      const doc = parseEmail(html);
      const fields = doc.nodes.flatMap(({ id }) => describeElement(doc, id)?.fields ?? []);
      const kinds = fields.map(({ source }) => findLostPlaceholder(source ?? "", "")?.kind);
      return [file, new Set(kinds.filter(Boolean))];
    })
    .filter(([, kinds]) => kinds.size);
  const integrations = [...templates.keys()].filter((file) => /^(supabase|better-auth)-/.test(file));
  assert.deepEqual(
    checked.map(([file]) => file).sort(),
    // Its only links are to the site.
    integrations.filter((file) => file !== "supabase-password-changed.html").sort(),
  );
  checked.forEach(([file, kinds]) => {
    const isCode = /otp|reauthentication/.test(file);
    assert.deepEqual([...kinds], [isCode ? "code" : "link"], file);
  });
});
