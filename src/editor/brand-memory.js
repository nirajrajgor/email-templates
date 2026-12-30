// Remembers the company name, the brand color and the logo that people set, to offer them
// in the next email. It is one brand for the whole browser, unlike the edits, which each
// template has on its own.

const KEY = "email-templates:brand";
const PARTS = ["name", "color", "logo"];

const isSet = (part) => Boolean(part) && part.from !== part.to;

const isValid = (brand) =>
  typeof brand?.id === "string" &&
  ["string", "undefined"].includes(typeof brand.name) &&
  (brand.color === undefined || /^#[0-9a-f]{6}$/.test(brand.color)) &&
  (brand.logo === undefined || /^https?:\/\//i.test(brand.logo));

// A brand without a logo has the key that it had before there were any.
const toKey = ({ name, color, logo }) => JSON.stringify([name, color, ...(logo ? [logo] : [])]);

// id is the template. getParts returns the name, the color and the logo of its email, each
// as { from, to }, or without the ones that the email doesn't have.
export const createBrandMemory = ({ id, getParts, getStorage = () => localStorage }) => {
  // Each email has its own entry, and the last one is the brand. When someone resets the
  // email that they tried a color in, the brand is the one before it again.
  const read = () => {
    try {
      const { brands, declined } = JSON.parse(getStorage().getItem(KEY));
      return { brands: brands.filter(isValid), declined: { ...declined } };
    } catch {
      return { brands: [], declined: {} };
    }
  };
  const write = (state) => {
    try {
      getStorage().setItem(KEY, JSON.stringify(state));
    } catch {
      // Without storage there is nothing to offer in the next email.
    }
  };

  const readParts = () => JSON.stringify(getParts());
  let seen = readParts();

  return {
    // Call this after each change to the email. Only a new part of the brand counts, so an
    // edit to an older email doesn't bring back its brand.
    sync: () => {
      if (readParts() === seen) return;
      seen = readParts();
      const parts = getParts();
      const state = read();
      const own = state.brands.find((brand) => brand.id === id);
      const brands = state.brands.filter((brand) => brand.id !== id);
      const before = brands.at(-1);
      if (PARTS.some((key) => isSet(parts[key]))) {
        // What was not set here stays as the brand had it.
        const pickPart = (key) => {
          if (isSet(parts[key])) return parts[key].to;
          return parts[key] ? before?.[key] : (own ?? before)?.[key];
        };
        const name = pickPart("name");
        // Another name is another brand, and the color and the logo don't belong to that.
        const isOther = before?.name && name !== before.name;
        const pickRest = (key) => (isOther && !isSet(parts[key]) ? undefined : pickPart(key));
        brands.push({ id, name, color: pickRest("color"), logo: pickRest("logo") });
      }
      write({ ...state, brands });
    },

    // Whether this is the first email that anyone set a brand in.
    isFirst: () => {
      const { brands } = read();
      return brands.length === 1 && brands[0].id === id;
    },

    // What of the brand this email can take over, or null. Someone who has set another name
    // or logo here has made their choice.
    findOffer: () => {
      const brand = read().brands.at(-1);
      const parts = getParts();
      if (!brand) return null;
      if (isSet(parts.name) || isSet(parts.logo)) return null;
      const keys = PARTS.filter(
        (key) => parts[key] && brand[key] && parts[key].to !== brand[key],
      );
      return keys.length ? Object.fromEntries(keys.map((key) => [key, brand[key]])) : null;
    },

    // Whether there is no need to ask: the offer was turned down here, or someone chose a
    // color of their own. Another brand is a new offer.
    isAnswered: () => {
      const { brands, declined } = read();
      const brand = brands.at(-1);
      if (!brand) return false;
      return declined[id] === toKey(brand) || isSet(getParts().color);
    },
    decline: () => {
      const state = read();
      const brand = state.brands.at(-1);
      if (brand) write({ ...state, declined: { ...state.declined, [id]: toKey(brand) } });
    },
  };
};
