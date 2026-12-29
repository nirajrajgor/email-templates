// Loads the pictures that people link to, to learn their size and whether they work.

// Someone may still be typing the link, so a failure is not reported right away.
const FAILURE_DELAY = 1000;
// A download does not wait longer than this for a picture.
const MAX_WAIT = 3000;

// A link can have a placeholder that the email tool fills in, which can't be loaded here.
const hasPlaceholder = (src) => /[{}<>|[\]]|%%/.test(src);
const canLoad = (src) => /^\s*https?:\/\/[^\s/]/i.test(src) && !hasPlaceholder(src);

const loadPicture = (src) =>
  new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const { naturalWidth: width, naturalHeight: height } = image;
      // Some browsers have no size for an SVG that does not say its own.
      resolve({ isLoaded: true, size: width && height ? { width, height } : null });
    };
    image.onerror = () => resolve({ isLoaded: false });
    image.src = src;
  });

// getLinks returns the links that are in the email now. onSize gets the size of a
// picture, and onResult runs once it is known whether one of those loads.
export const createPictureCheck = ({ getLinks, onSize, onResult }) => {
  const loading = new Map();
  const loaded = new Set();
  const failed = new Set();

  const check = async (src) => {
    const start = Date.now();
    const { isLoaded, size } = await loadPicture(src);
    loading.delete(src);
    if (isLoaded) {
      loaded.add(src);
      if (size) onSize(src, size);
      onResult();
      return;
    }
    setTimeout(() => {
      // Left out when the link has changed since, so typing it again tries it again.
      if (!getLinks().includes(src)) return;
      failed.add(src);
      onResult();
    }, FAILURE_DELAY - (Date.now() - start));
  };

  return {
    hasFailed: (src) => failed.has(src),
    hasLoaded: (src) => loaded.has(src),
    // A link with a placeholder is as good as it gets here.
    isUsable: (src) => loaded.has(src) || hasPlaceholder(src),
    isLoading: () => getLinks().some((src) => loading.has(src)),
    // Call this when the links may have changed. Returns whether there are new ones.
    update: () => {
      const links = getLinks();
      failed.forEach((src) => {
        if (!links.includes(src)) failed.delete(src);
      });
      const added = links.filter(
        (src) => canLoad(src) && ![loading, loaded, failed].some((known) => known.has(src)),
      );
      added.forEach((src) => loading.set(src, check(src)));
      return added.length > 0;
    },
    settle: () =>
      Promise.race([
        Promise.all(getLinks().map((src) => loading.get(src))),
        new Promise((resolve) => setTimeout(resolve, MAX_WAIT)),
      ]),
  };
};
