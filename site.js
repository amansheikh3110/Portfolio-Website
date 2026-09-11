// Page-chrome interactions for the content sections below the WebGL hero.
// Kept separate from main.js so the Three.js render loop stays focused on
// the scene; this file is plain DOM/CSS work only.

(function initCursor() {
  // Only on devices with a real mouse -- a synthetic cursor over touch input
  // just adds a stray dot with nothing driving it.
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  const cursor = document.getElementById('custom-cursor');
  if (!cursor) return;
  const cursorText = document.getElementById('cursor-text');

  document.body.classList.add('has-custom-cursor');

  let mouseX = window.innerWidth / 2;
  let mouseY = window.innerHeight / 2;
  let curX = mouseX;
  let curY = mouseY;

  window.addEventListener('mousemove', (e) => {
    mouseX = e.clientX;
    mouseY = e.clientY;
  });

  function animateCursor() {
    // Lerped trail so the ring drifts toward the pointer rather than
    // snapping to it -- the "magnetic" feel.
    curX += (mouseX - curX) * 0.22;
    curY += (mouseY - curY) * 0.22;
    cursor.style.left = `${curX}px`;
    cursor.style.top = `${curY}px`;
    requestAnimationFrame(animateCursor);
  }
  animateCursor();

  document.querySelectorAll('a, button').forEach((el) => {
    el.addEventListener('mouseenter', () => {
      cursor.classList.add('cursor-hover');
      const label = el.getAttribute('data-cursor');
      if (label && cursorText) {
        cursorText.textContent = label;
        cursor.classList.add('cursor-labeled');
      }
    });
    el.addEventListener('mouseleave', () => {
      cursor.classList.remove('cursor-hover', 'cursor-labeled');
    });
  });
})();

(function initMobileNav() {
  const toggle = document.getElementById('nav-toggle');
  const panel = document.getElementById('mobile-nav');
  const scrim = document.getElementById('mobile-nav-scrim');
  if (!toggle || !panel || !scrim) return;

  function setOpen(open) {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    panel.classList.toggle('is-open', open);
    scrim.classList.toggle('is-open', open);
    document.body.classList.toggle('mobile-nav-open', open);
  }

  toggle.addEventListener('click', () => {
    setOpen(toggle.getAttribute('aria-expanded') !== 'true');
  });

  scrim.addEventListener('click', () => setOpen(false));

  panel.querySelectorAll('a').forEach((a) => {
    a.addEventListener('click', () => setOpen(false));
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setOpen(false);
  });

  // A resize past the mobile breakpoint (e.g. rotating a tablet, or a
  // desktop window being resized down and back up) shouldn't leave the
  // panel stuck open with no way to see the now-visible desktop nav.
  window.addEventListener('resize', () => {
    if (window.innerWidth > 960) setOpen(false);
  });
})();

(function initScrollChrome() {
  const header = document.getElementById('site-header');
  const navLinks = document.querySelectorAll('.site-nav a[data-nav], .mobile-nav a[data-nav]');
  const sectionIndicator = document.getElementById('nav-section-indicator');
  const sections = ['home', 'about', 'skills', 'experience', 'projects', 'research', 'education', 'contact'];

  // el.offsetTop is relative to the nearest *positioned* ancestor, not the
  // document -- both #app and .site-content are position:relative, so the
  // old code was comparing an absolute scroll position against numbers
  // relative to two different, unrelated containers. getBoundingClientRect
  // + scrollY gives the real document-relative position regardless of any
  // ancestor's positioning.
  function docTop(el) {
    return el.getBoundingClientRect().top + window.scrollY;
  }

  function onScroll() {
    if (header) header.classList.toggle('is-scrolled', window.scrollY > 40);

    // Small fixed lookahead (just past the fixed header) rather than a
    // fraction of viewport height -- a percentage-based probe overshoots
    // into the next section whenever a section is shorter than that
    // fraction, which is exactly what was happening here.
    const headerHeight = header ? header.getBoundingClientRect().height : 0;
    const probe = window.scrollY + headerHeight + 40;

    let current = 'home';
    for (const id of sections) {
      const el = document.getElementById(id);
      if (el && probe >= docTop(el)) current = id;
    }

    // The last section (Contact) can be shorter than the gap the probe
    // looks ahead by, and the page can't scroll any further to compensate
    // once you're at the bottom -- so the probe-vs-docTop check above can
    // never fire for it. If we're at (or essentially at) max scroll, we are
    // definitionally looking at the last section.
    const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    if (atBottom) {
      current = sections[sections.length - 1];
    }

    navLinks.forEach((link) => {
      link.classList.toggle('is-active', link.dataset.nav === current);
    });

    // Matches the reference's live telemetry format exactly:
    // "● 01 / 07 // HERO", updating both the number and the name on scroll.
    if (sectionIndicator) {
      const total = sections.length;
      const index = sections.indexOf(current) + 1;
      const pad = (n) => String(n).padStart(2, '0');
      sectionIndicator.textContent = `● ${pad(index)} / ${pad(total)} // ${current.toUpperCase()}`;
    }
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
})();

(function initScrollReveal() {
  const targets = document.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window) || targets.length === 0) {
    targets.forEach((el) => el.classList.add('is-visible'));
    return;
  }

  // threshold requires that fraction of the TARGET's own area to be visible.
  // Several .reveal targets are full grids/containers taller than a
  // viewport (about-copy, skills-grid, project-grid), so a 0.15 threshold
  // could go the entire page without ever being satisfied during a normal
  // incremental scroll -- fire as soon as any part enters instead.
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0, rootMargin: '0px 0px -5% 0px' }
  );

  targets.forEach((el) => observer.observe(el));
})();

(function initCountUp() {
  // Counts up any element with data-count-to (a plain number, decimals ok)
  // from 0 to that value once it scrolls into view. data-count-suffix is
  // appended as-is (e.g. "+", "%", "x"); decimal targets keep one decimal
  // place, integer targets get thousands separators (1,000 not 1000).
  const els = document.querySelectorAll('[data-count-to]');
  if (els.length === 0) return;

  function format(value, isDecimal) {
    return isDecimal ? value.toFixed(1) : Math.round(value).toLocaleString('en-US');
  }

  function animateCount(el) {
    const target = parseFloat(el.dataset.countTo);
    if (Number.isNaN(target)) return;
    const suffix = el.dataset.countSuffix || '';
    const isDecimal = el.dataset.countTo.includes('.');
    const duration = 1100;
    const start = performance.now();

    function tick(now) {
      const t = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - t, 3); // ease-out cubic
      el.textContent = format(target * eased, isDecimal) + suffix;
      if (t < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  if (!('IntersectionObserver' in window)) {
    els.forEach(animateCount);
    return;
  }

  const countObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          animateCount(entry.target);
          countObserver.unobserve(entry.target);
        }
      });
    },
    { threshold: 0, rootMargin: '0px 0px -5% 0px' }
  );
  els.forEach((el) => countObserver.observe(el));
})();

(function initCardTilt() {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  // .project-card no longer exists -- projects are full-width rows now
  // (see the Projects section markup), which don't suit a tilt effect.
  const cards = document.querySelectorAll('.focus-card');
  const maxTilt = 6; // degrees

  cards.forEach((card) => {
    card.addEventListener('mousemove', (e) => {
      const rect = card.getBoundingClientRect();
      const px = (e.clientX - rect.left) / rect.width - 0.5;
      const py = (e.clientY - rect.top) / rect.height - 0.5;
      card.style.transform = `perspective(700px) rotateX(${(-py * maxTilt).toFixed(2)}deg) rotateY(${(px * maxTilt).toFixed(2)}deg)`;
    });
    card.addEventListener('mouseleave', () => {
      card.style.transform = 'perspective(700px)';
    });
  });
})();

(function initEmbers() {
  // Ported from the reference (stitch_cinematic_obsidian_ai_engineer_experience
  // / index3.html): a sparse Canvas2D ember field, independent of the WebGL
  // sparkles in main.js -- this one drifts over the whole fixed viewport,
  // in front of the smoke but behind all text (see #emberCanvas in style.css).
  const canvas = document.getElementById('emberCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let width = (canvas.width = window.innerWidth);
  let height = (canvas.height = window.innerHeight);

  window.addEventListener('resize', () => {
    width = canvas.width = window.innerWidth;
    height = canvas.height = window.innerHeight;
  });

  // Exact reference values (28 particles, 0.6-2.4px, 0.2-0.8 alpha). A
  // previous pass boosted these thinking they were too subtle to see, but
  // the real cause was a CSS opacity:0 bug hiding the whole canvas -- now
  // that it's fixed, the reference's original sparse tuning is correct.
  const particleCount = 28;
  const particles = [];

  for (let i = 0; i < particleCount; i++) {
    particles.push({
      x: Math.random() * width,
      y: Math.random() * height,
      size: Math.random() * 1.8 + 0.6,
      speedY: Math.random() * 0.45 + 0.15,
      speedX: (Math.random() - 0.5) * 0.25,
      opacity: Math.random() * 0.6 + 0.2,
      life: Math.random() * 100
    });
  }

  function renderEmbers() {
    ctx.clearRect(0, 0, width, height);
    for (let i = 0; i < particleCount; i++) {
      const p = particles[i];
      p.y -= p.speedY; // Moves particles upwards
      p.x += p.speedX; // Gives them slight horizontal drift
      p.life += 0.2;

      // Twinkle opacity using a sine wave
      const alpha = (Math.sin(p.life) * 0.5 + 0.5) * p.opacity;

      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);

      // Ember orange-red with a soft glow (#FF4D00-ish, matches --accent)
      ctx.fillStyle = `rgba(255, ${77 + Math.floor(Math.random() * 50)}, 0, ${alpha})`;
      ctx.shadowBlur = 6;
      ctx.shadowColor = '#FF4D00';
      ctx.fill();

      // Reset loop: when a particle floats off the top, it respawns at the bottom
      if (p.y < -10) {
        p.y = height + 10;
        p.x = Math.random() * width;
      }
    }
    requestAnimationFrame(renderEmbers);
  }
  renderEmbers();
})();
