const fs = require("fs");
const path = require("path");
const cheerio = require("cheerio");

const BASE_URL = "https://nirajrajgor.github.io/email-templates/";
const DIST_DIR = path.resolve(__dirname, "..", "dist");
const GOOGLE_VERIFICATION_FILE = /^google[a-z0-9]+\.html$/i;

// The date each main page last changed for a visitor or a crawler. Update it by
// hand with the page. A lastmod that moves on every build teaches crawlers to
// ignore it, so a page missing here gets no lastmod.
const MAIN_PAGE_LASTMOD = new Map([
  [BASE_URL, "2026-12-22"],
  [`${BASE_URL}account-email-templates.html`, "2026-12-22"],
  [`${BASE_URL}auth-email-templates.html`, "2026-11-17"],
  [`${BASE_URL}better-auth.html`, "2026-11-17"],
  [`${BASE_URL}ecommerce-email-templates.html`, "2026-12-16"],
  [`${BASE_URL}marketing-email-templates.html`, "2026-12-22"],
  [`${BASE_URL}newsletter-email-templates.html`, "2026-11-17"],
  [`${BASE_URL}supabase.html`, "2026-11-17"],
]);

function toUrl(filePath) {
  const relative = path.relative(DIST_DIR, filePath).replace(/\\/g, "/");
  // Collapse any trailing "index.html" so sub-folders map to a clean URL.
  const clean = relative.replace(/index\.html$/i, "");
  return `${BASE_URL}${clean}`;
}

function hasNoIndex($) {
  return ($('meta[name="robots"]').attr("content") || "")
    .toLowerCase()
    .split(",")
    .map((value) => value.trim())
    .includes("noindex");
}

function toPlainText($node) {
  return $node.text().replace(/\s+/g, " ").trim();
}

// Built from the heading, the description and the breadcrumb, which only the
// collection pages have.
function buildCollectionJsonLd($, url) {
  const crumbs = $(".collection-breadcrumb")
    .find("a, span:not([aria-hidden])")
    .map((_, crumb) => toPlainText($(crumb)))
    .get();
  if (crumbs.length === 0) return null;

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        "@id": `${url}#collection`,
        url,
        name: toPlainText($("h1")),
        description: $('meta[name="description"]').attr("content"),
        isAccessibleForFree: true,
        inLanguage: "en",
        breadcrumb: { "@id": `${url}#breadcrumb` },
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${url}#breadcrumb`,
        itemListElement: crumbs.map((name, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name,
          item: index === 0 ? BASE_URL : url,
        })),
      },
    ],
  };
}

// Built from the visible FAQ so the markup and the page cannot drift apart.
function buildFaqJsonLd($) {
  const mainEntity = $("#faq details")
    .map((_, item) => {
      const $answer = $(item).clone();
      $answer.find("summary").remove();
      $answer.find("ol > li").each((_, step) => {
        $(step).prepend(`${$(step).index() + 1}. `);
      });
      // Keep words in adjacent blocks apart once the tags are stripped.
      $answer.find("p, li, br").after(" ");

      return {
        "@type": "Question",
        name: toPlainText($(item).find("summary")),
        acceptedAnswer: {
          "@type": "Answer",
          text: toPlainText($answer),
        },
      };
    })
    .get();

  if (mainEntity.length === 0) return null;

  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity,
  };
}

// People copy and download the built templates, so this adds one line and leaves
// the rest of the file as it was written. Parsing it would change its characters.
function addNoIndex(html) {
  return html.replace(
    /^([ \t]*)<\/head>/m,
    '$1  <meta name="robots" content="noindex, follow" />\n$&',
  );
}

function injectSeo(htmlPath) {
  const html = fs.readFileSync(htmlPath, "utf8");
  const $ = cheerio.load(html);
  const canonicalUrl = toUrl(htmlPath);
  const noindex = hasNoIndex($);

  // Canonical tag
  if (!noindex && $('link[rel="canonical"]').length === 0) {
    $("head").append(`\n    <link rel="canonical" href="${canonicalUrl}" />`);
  }

  const jsonLd = noindex
    ? []
    : [buildCollectionJsonLd($, canonicalUrl), buildFaqJsonLd($)].filter(Boolean);
  jsonLd.forEach((data) => {
    // Escape "<" so answer text can never close the script element.
    const json = JSON.stringify(data).replace(/</g, "\\u003c");
    $("head").append(`\n    <script type="application/ld+json">${json}</script>`);
  });

  // X reads the title, description and image from the og: tags.
  if (!noindex && $('meta[name="twitter:card"]').length === 0) {
    $("head").append(
      '\n    <meta name="twitter:card" content="summary_large_image" />',
    );
  }

  fs.writeFileSync(htmlPath, $.html(), "utf8");

  return { noindex, url: canonicalUrl };
}

function buildSitemap(urls) {
  const items = urls.sort().map((url) => {
    const lastmod = MAIN_PAGE_LASTMOD.get(url);
    return `  <url>
    <loc>${url}</loc>${lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ""}
  </url>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${items.join("\n")}
</urlset>
`;
}

function run() {
  if (!fs.existsSync(DIST_DIR)) {
    console.error("Dist directory does not exist. Run vite build first.");
    process.exit(1);
  }

  const htmlFiles = fs
    .globSync("**/*.html", { cwd: DIST_DIR })
    .filter((file) => !GOOGLE_VERIFICATION_FILE.test(file));
  const urls = [];

  htmlFiles.forEach((file) => {
    const fullPath = path.join(DIST_DIR, file);
    if (path.dirname(file) === "templates") {
      fs.writeFileSync(fullPath, addNoIndex(fs.readFileSync(fullPath, "utf8")));
      return;
    }
    const { noindex, url } = injectSeo(fullPath);
    if (!noindex) urls.push(url);
  });

  fs.writeFileSync(path.join(DIST_DIR, "sitemap.xml"), buildSitemap(urls));

  console.log("SEO: wrote sitemap.xml and updated the pages");
}

if (require.main === module) run();

module.exports = { addNoIndex, buildFaqJsonLd };
