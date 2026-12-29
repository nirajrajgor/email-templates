// Finds the page of the gallery that someone opened a template from, to send them
// back there. The browser keeps the address of that page when the template is
// reloaded, and has none when it is opened from a shared link.
import { COLLECTIONS } from "../gallery/collections.js";

const PAGES = [{ page: "index.html" }, ...COLLECTIONS];

// The site also serves "supabase.html" as "supabase", and "index.html" as "/".
const toPath = (url) => url.pathname.replace(/\.html$/, "").replace(/\/index$/, "/");

// Returns { page, label }, without a label for the homepage, or null when they came
// from anywhere else.
export const findBackPage = (referrer, current) => {
  if (!referrer) return null;
  const from = new URL(referrer);
  if (from.origin !== new URL(current).origin) return null;
  return PAGES.find(({ page }) => toPath(new URL(page, current)) === toPath(from)) ?? null;
};
