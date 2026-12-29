// Loads the pictures that people link to, to learn their size and whether they work.

// Someone may still be typing the link, so a failure is not reported right away.
const FAILURE_DELAY = 1000;
// A download does not wait longer than this for a picture.
const MAX_WAIT = 3000;

// A link can have a placeholder that the email tool fills in, which can't be loaded here.
const canLoad = (src) => /^\s*https?:\/\/[^\s/]/i.test(src) && !/[{}<>|[\]]|%%/.test(src);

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
// picture, and onFailure runs when one of those did not load.
export const createPictureCheck = ({ getLinks, onSize, onFailure }) => {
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
      return;
    }
    setTimeout(() => {
      // Left out when the link has changed since, so typing it again tries it again.
      if (!getLinks().includes(src)) return;
      failed.add(src);
      onFailure();
    }, FAILURE_DELAY - (Date.now() - start));
  };

  return {
    hasFailed: (src) => failed.has(src),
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
