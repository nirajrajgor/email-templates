const SCROLL_SPEED = 110;
const OVERFLOW_THRESHOLD = 8;

const prefersReducedMotion = window.matchMedia(
  "(prefers-reduced-motion: reduce)",
).matches;

document.querySelectorAll("main article.wrapper").forEach((card) => {
  const container = card.querySelector('div[class*="aspect-"]');
  const image = container.querySelector("img");

  // Cover would crop the email's own margins, so remove it once.
  image.classList.remove("object-cover");

  let scrollDelta = 0;

  const resetScroll = () => {
    image.style.transition = "transform .6s ease-out";
    image.style.transform = "translateY(0)";
  };

  const syncPreview = () => {
    const containerWidth = container.clientWidth;
    const containerHeight = container.clientHeight;
    const imageWidth = image.naturalWidth;
    const imageHeight = image.naturalHeight;
    if (!containerWidth || !containerHeight || !imageWidth || !imageHeight) {
      return false;
    }

    const displayedHeight = imageHeight * (containerWidth / imageWidth);
    scrollDelta = Math.max(0, displayedHeight - containerHeight);
    const isScrollable = scrollDelta >= OVERFLOW_THRESHOLD;

    image.classList.toggle("h-full", !isScrollable);
    image.classList.toggle("h-auto", isScrollable);
    image.classList.toggle("object-contain", !isScrollable);

    if (!isScrollable) resetScroll();
    return isScrollable;
  };

  const startScroll = () => {
    if (!image.complete) {
      image.addEventListener("load", startScroll, { once: true });
      return;
    }
    if (!syncPreview()) return;

    const duration = scrollDelta / SCROLL_SPEED;
    image.style.transition = `transform ${duration}s linear`;
    image.style.transform = `translateY(-${scrollDelta}px)`;
  };

  image.addEventListener("load", syncPreview);
  new ResizeObserver(syncPreview).observe(container);

  // Only the hover scroll is motion-gated; sizing always runs.
  if (prefersReducedMotion) return;
  container.addEventListener("mouseenter", startScroll);
  container.addEventListener("mouseleave", resetScroll);
  container.addEventListener("touchstart", startScroll, { passive: true });
  container.addEventListener("touchend", resetScroll, { passive: true });
});
