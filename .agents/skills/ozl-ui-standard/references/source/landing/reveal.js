import { createLifecycleScope } from './lifecycle.js';

export function initReveal(extraSelector = '') {
  const scope = createLifecycleScope();
  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  if (!motionQuery.matches && "IntersectionObserver" in window) {
    const targets = [
      ...document.querySelectorAll(
        ".section-heading, .exclusive-showcase-copy, .exclusive-showcase-stage, .archive-heading, .project-row, .projects-private-note, .hackalem-copy, .hackalem-visual, .about-panel, .footer-inner" + (extraSelector ? ', ' + extraSelector : '')
      ),
    ];

    const clearReveal = (element) => {
      element.classList.remove("scroll-reveal", "is-visible");
      element.removeAttribute("data-reveal");
      element.style.removeProperty("--reveal-delay");
    };

    const observer = scope.observer((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const element = entry.target;
        element.classList.add("is-visible");
        observer.unobserve(element);

        const finish = (event) => {
          if (event.target !== element) return;
          element.removeEventListener("animationend", finish);
          clearReveal(element);
        };
        scope.listen(element, "animationend", finish);
      }
    }, { rootMargin: "0px 0px -8% 0px", threshold: .08 });

    for (const element of targets) {
      if (element.getBoundingClientRect().top < window.innerHeight * .9) continue;

      if (element.matches(".exclusive-showcase-stage")) {
        element.dataset.reveal = "fade";
        element.style.setProperty("--reveal-delay", "120ms");
      } else if (element.matches(".hackalem-visual")) {
        element.dataset.reveal = "side";
        element.style.setProperty("--reveal-delay", "100ms");
      } else if (element.matches(".project-row")) {
        const siblings = [...element.parentElement.children];
        element.style.setProperty("--reveal-delay", `${(siblings.indexOf(element) % 3) * 60}ms`);
      }

      element.classList.add("scroll-reveal");
      observer.observe(element);
    }

    scope.listen(motionQuery, "change", (event) => {
      if (!event.matches) return;
      observer.disconnect();
      targets.forEach(clearReveal);
    });
  }

  return () => {
    scope.dispose();
  };
}
