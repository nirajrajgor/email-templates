import { globSync, readFileSync } from "fs";
import { resolve } from "path";
import { defineConfig, normalizePath } from "vite";
import { ViteImageOptimizer } from "vite-plugin-image-optimizer";
import { renderCards } from "./src/gallery/cards.js";

const PARTIALS_DIR = resolve(__dirname, "partials");
const TEMPLATE_METADATA = normalizePath(
  resolve(__dirname, "scripts/template-metadata.json"),
);

// Replaces each `<!-- include partials/name.html -->` line with that file, at
// the line's indentation. It runs in the dev server and in the build, so each
// page that ships is still one complete HTML file.
const includePartials = () => ({
  name: "include-partials",
  transformIndexHtml: {
    order: "pre",
    handler: (html) =>
      html.replace(
        /^([ \t]*)<!-- include (partials\/[\w-]+\.html) -->$/gm,
        (_, indent, file) =>
          readFileSync(resolve(__dirname, file), "utf8")
            .trimEnd()
            .replace(/^(?=.)/gm, indent),
      ),
  },
  // A partial is not a module, so a change to one has to reload the page.
  handleHotUpdate({ file, server }) {
    if (file.startsWith(PARTIALS_DIR)) server.hot.send({ type: "full-reload" });
  },
});

// Writes the template cards into each page from the metadata. Like the
// partials, it runs before the build reads the page, so the cards ship as HTML.
const templateCards = () => ({
  name: "template-cards",
  enforce: "pre",
  transformIndexHtml: {
    order: "pre",
    handler: (html) =>
      renderCards(html, JSON.parse(readFileSync(TEMPLATE_METADATA, "utf8"))),
  },
  // The search script imports the metadata too. It gets only the fields it
  // reads, so the homepage wording is not downloaded a second time.
  transform(code, id) {
    if (id !== TEMPLATE_METADATA) return null;
    const entries = Object.entries(JSON.parse(code)).map(
      ([file, { lastmod, image, title, description, categories }]) => [
        file,
        { lastmod, image, title, description, categories },
      ],
    );
    return JSON.stringify(Object.fromEntries(entries));
  },
  // The cards are not a module, so a change to them has to reload the page.
  // Vite would reload it again for the search script, so that is turned off.
  handleHotUpdate({ file, server }) {
    if (file !== TEMPLATE_METADATA) return undefined;
    server.hot.send({ type: "full-reload" });
    return [];
  },
});

export default defineConfig({
  base: "/email-templates/",
  build: {
    rollupOptions: {
      // The pages are listed by name, because a deploy publishes whatever is
      // built here, and a local draft must not go public with it.
      input: [
        "index.html",
        "preview.html",
        "supabase.html",
        "better-auth.html",
        "ecommerce-email-templates.html",
        "marketing-email-templates.html",
        "newsletter-email-templates.html",
        "account-email-templates.html",
        "auth-email-templates.html",
        ...globSync("templates/*.html"),
      ],
    },
  },
  plugins: [
    includePartials(),
    templateCards(),
    // Its JPG and WebP output is larger than the source, and SVGO would empty
    // icons.svg, because it cannot see references from outside the file.
    ViteImageOptimizer({ test: /\.png$/ }),
  ],
});
