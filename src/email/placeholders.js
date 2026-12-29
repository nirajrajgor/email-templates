// The placeholders in the Supabase and Better Auth emails that stand for a code or a link
// of one person, such as {{ .Token }}. A text or a link that is typed over one sends the
// same code or link to everyone.

import { toText } from "./rich-text.js";

// {{ .SiteURL }} is not one of them. It is the same for everyone, so people can put their
// own address there.
const KINDS = [
  { kind: "code", regex: /^(?:\{\{ \.Token \}\}|\$\{otp\})$/ },
  { kind: "link", regex: /^(?:\{\{ \.ConfirmationURL \}\}|\$\{(?:url|inviteLink)\})$/ },
];
// People can use another one, such as a link with {{ .TokenHash }} in it.
const ANY_RE = /\{\{[^{}]*\w[^{}]*\}\}|\$\{[^{}]*\w[^{}]*\}/;

// source is what the file has in a field, and value what it has now. Returns null when no
// placeholder was lost, or:
// - placeholder: the one from the file, and kind: "code" or "link".
// - isFilled: whether something else took its place that people would take for a real one.
export const findLostPlaceholder = (source, value) => {
  const placeholder = toText(source).trim();
  const kind = KINDS.find(({ regex }) => regex.test(placeholder))?.kind;
  const text = toText(value).trim();
  if (!kind || ANY_RE.test(text)) return null;
  return { placeholder, kind, isFilled: kind === "code" ? /\d/.test(text) : text !== "" };
};
