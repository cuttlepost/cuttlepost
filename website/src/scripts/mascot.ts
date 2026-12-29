// Moves the mascot on the landing page. The page reads the same without it.
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Runs `action` the first time most of `element` is on screen. */
function whenSeen(element: Element, action: () => void) {
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry?.isIntersecting) return;
    observer.disconnect();
    action();
  }, { threshold: 0.6 });
  observer.observe(element);
}

// Hero: the eyes follow the pointer, and shut when it reaches the hidden address.
const sitter = document.querySelector<HTMLElement>(".sitter");
const hero = document.querySelector<HTMLElement>(".hero");
const address = document.querySelector<HTMLElement>(".mail .bar");
if (sitter && hero && address) {
  if (!still) {
    hero.addEventListener("pointermove", (event) => {
      const box = sitter.getBoundingClientRect();
      const x = event.clientX - box.left - box.width / 2;
      const y = event.clientY - box.top - box.height / 2;
      const distance = Math.hypot(x, y) || 1;
      const reach = Math.min(4.5, distance / 20);
      sitter.style.setProperty("--look-x", `${(x / distance) * reach}px`);
      sitter.style.setProperty("--look-y", `${(y / distance) * reach}px`);
    }, { passive: true });
  }
  let reopen = 0;
  address.addEventListener("pointerenter", () => {
    clearTimeout(reopen);
    sitter.classList.add("shy");
  });
  // A tap leaves at once, so give it time to be seen.
  address.addEventListener("pointerleave", (event) => {
    reopen = window.setTimeout(() => sitter.classList.remove("shy"), event.pointerType === "mouse" ? 0 : 1200);
  });
}

const disguises = document.querySelector(".disguise ul");
if (disguises && !still) {
  disguises.classList.add("undisguised");
  whenSeen(disguises, () => disguises.classList.remove("undisguised"));
}

const mascot = document.querySelector(".closing .mascot");
if (mascot && !still) {
  const wink = () => mascot.classList.add("winking");
  mascot.classList.add("awake");
  mascot.addEventListener("animationend", (event) => {
    if ((event as AnimationEvent).animationName === "hop") mascot.classList.remove("winking");
  });
  whenSeen(mascot, wink);
  const open = document.querySelector(".closing .btn-primary");
  open?.addEventListener("pointerenter", wink);
  open?.addEventListener("focus", wink);
}
