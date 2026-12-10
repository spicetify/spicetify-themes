function waitForElement(els, func, timeout = 100) {
  const queries = els.map((el) => document.querySelector(el));
  if (queries.every((a) => a)) {
    func(queries);
  } else if (timeout > 0) {
    setTimeout(waitForElement, 300, els, func, --timeout);
  }
}

function random(min, max) {
  // min inclusive max exclusive
  return Math.random() * (max - min) + min;
}

// the grid child occupying the given grid area (classes are hashed now)
function findGridChild(container, area) {
  return [...container.children].find((c) =>
    getComputedStyle(c).gridArea.split(' / ')[0] === area
  );
}

// Spotify 1.3.6 removed .Root__top-container; the global nav's parent is the root grid
waitForElement(['#global-nav-bar'], ([globalNav]) => {
  const topContainer = globalNav.parentElement;
  topContainer.classList.add('starrynight-top-container');
  const rs = window.getComputedStyle(document.documentElement);

  const backgroundContainer = document.createElement('div');
  backgroundContainer.className = 'starrynight-bg-container';
  // prepend so the sky sits behind the panels instead of over them
  topContainer.prepend(backgroundContainer);

  /*
  Performance notes: the sky used to be one <div> per star (500-2000 nodes) with
  box-shadow animations, which repainted every frame. Now:
  - static stars are painted once into a single <canvas> (again only on resize);
  - twinkling glows sit in 4 layers (one per twinkle pattern) and only their
    opacity is animated, which the compositor (GPU) handles without repainting;
  - shooting stars use the Web Animations API (transform/opacity only), so they
    are restarted without forcing a layout.
  */

  // create the stars (positions in %, so they follow window resizes)
  const canvasSize =
    backgroundContainer.clientWidth * backgroundContainer.clientHeight;
  const starsFraction = canvasSize / 4000;
  const stars = [];
  for (let i = 0; i < starsFraction; i++) {
    stars.push({
      x: random(0, 99),
      y: random(0, 99),
      size: Math.random() < 0.5 ? 1 : 2,
      opacity: random(0.5, 1),
      // 1 in 5 stars twinkles, with one of 4 patterns
      twinkle: Math.random() < 1 / 5 ? Math.floor(Math.random() * 4) : -1,
    });
  }

  const canvas = document.createElement('canvas');
  canvas.className = 'starrynight-stars';
  backgroundContainer.appendChild(canvas);

  function drawStars() {
    const w = backgroundContainer.clientWidth;
    const h = backgroundContainer.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.fillStyle = rs.getPropertyValue('--spice-star').trim() || '#ffffff';
    for (const star of stars) {
      const x = (star.x / 100) * w;
      const y = (star.y / 100) * h;
      ctx.globalAlpha = star.opacity;
      ctx.beginPath();
      ctx.arc(x + star.size / 2, y + star.size / 2, star.size / 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  drawStars();

  let resizeTimer;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(drawStars, 150);
  }).observe(backgroundContainer);

  // twinkling glows: one composited layer per pattern, only its opacity animates
  const twinkleLayers = [1, 2, 3, 4].map((n) => {
    const layer = document.createElement('div');
    layer.className = `starrynight-twinkle starrynight-twinkle-${n}`;
    return layer;
  });
  for (const star of stars) {
    if (star.twinkle < 0) continue;
    const glow = document.createElement('div');
    glow.className = 'starrynight-glow';
    glow.style.left = `${star.x}%`;
    glow.style.top = `${star.y}%`;
    glow.style.width = `${star.size}px`;
    glow.style.height = `${star.size}px`;
    glow.style.opacity = star.opacity;
    twinkleLayers[star.twinkle].appendChild(glow);
  }
  backgroundContainer.append(...twinkleLayers);

  // handles resizing of playbar panel to match right sidebar below it
  // playbar/right sidebar located by testid / grid area
  waitForElement(['[data-testid="now-playing-bar"]'], ([bar]) => {
    const playbar = bar.closest('.starrynight-top-container > *');
    const rightbar = findGridChild(topContainer, 'right-sidebar');
    if (!playbar || !rightbar) return;
    playbar.classList.add('starrynight-playbar');
    rightbar.classList.add('starrynight-rightbar');

    // CSS makes the panel match the right sidebar's width; only give it its own
    // width (420px) when the right sidebar is closed.
    // the grid slot always stretches to the column, so measure the sidebar inside it
    // (collapsed, Spotify leaves a ~40px peek strip)
    const resizeObserver = new ResizeObserver(() => {
      const sidebar = rightbar.firstElementChild || rightbar;
      const sidebarOpen = sidebar.getBoundingClientRect().width > 50;
      playbar.style.width = sidebarOpen ? '' : '420px';
    });
    resizeObserver.observe(rightbar);
    if (rightbar.firstElementChild) resizeObserver.observe(rightbar.firstElementChild);

    // Spotify only loads a 64px thumbnail for this cover, which the theme shows at
    // 220px+, so it looks blurry: swap in the 640px version of the same image.
    const sharpenCover = () => {
      const img = bar.querySelector('[data-testid="cover-art-container"] img');
      const match = img && img.src.match(/^https:\/\/i\.scdn\.co\/image\/([0-9a-f]{40})$/);
      if (!match) return;
      const current = match[1];
      const images = (window.Spicetify && Spicetify.Player.data?.item?.images) || [];
      const large = images.find((i) => i.label === 'large') || images.find((i) => i.label === 'xlarge');
      let id = large && large.url.split(':').pop();
      // same picture = same last 24 characters (the first 16 encode the size)
      if (!id || id.slice(-24) !== current.slice(-24)) {
        // album covers: ab67616d + size code; 0000b273 is the 640px one
        id = current.startsWith('ab67616d') ? `ab67616d0000b273${current.slice(16)}` : null;
      }
      if (id && id !== current) img.src = `https://i.scdn.co/image/${id}`;
    };
    new MutationObserver(sharpenCover).observe(bar, {
      subtree: true,
      childList: true,
      attributeFilter: ['src'],
    });
    if (window.Spicetify && Spicetify.Player.addEventListener) {
      Spicetify.Player.addEventListener('songchange', () => setTimeout(sharpenCover, 0));
    }
    sharpenCover();
  });

  /*
  Pure CSS Shooting Star Animation Effect Copyright (c) 2021 by Delroy Prithvi (https://codepen.io/delroyprithvi/pen/LYyJROR)

  Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
  */
  const shootingStarKeyframes = [
    { transform: 'rotate(315deg) translateX(0)', opacity: 1 },
    { opacity: 1, offset: 0.7 },
    { transform: 'rotate(315deg) translateX(-1500px)', opacity: 0 },
  ];

  function placeShootingStar(shootingstar) {
    if (Math.random() < 0.75) {
      shootingstar.style.top = '-4px'; // hidden off screen when animation is delayed
      shootingstar.style.right = `${random(0, 90)}%`;
    } else {
      shootingstar.style.top = `${random(0, 50)}%`;
      shootingstar.style.right = '-4px'; // hidden when animation is delayed
    }
  }

  function launchShootingStar(shootingstar, duration, delay) {
    placeShootingStar(shootingstar);
    const animation = shootingstar.animate(shootingStarKeyframes, {
      duration,
      delay,
      easing: 'linear',
    });
    // relaunch from a new random spot, without forcing a layout
    animation.onfinish = () =>
      launchShootingStar(shootingstar, (Math.floor(Math.random() * 4) + 3) * 1000, 0);
  }

  const shootingStarGlowColor = `rgba(${rs
    .getPropertyValue('--spice-rgb-shooting-star-glow')
    .trim()},${0.1})`;
  for (let i = 0; i < 4; i++) {
    const shootingstar = document.createElement('span');
    shootingstar.className = 'shootingstar';
    shootingstar.style.boxShadow = `0 0 0 4px ${shootingStarGlowColor}, 0 0 0 8px ${shootingStarGlowColor}, 0 0 20px ${shootingStarGlowColor}`;
    backgroundContainer.appendChild(shootingstar);
    launchShootingStar(
      shootingstar,
      (Math.floor(Math.random() * 3) + 3) * 1000,
      Math.floor(Math.random() * 7) * 1000
    );
  }

  // stop the sky while Spotify is hidden or minimized
  const syncSkyWithVisibility = () => {
    for (const animation of backgroundContainer.getAnimations({ subtree: true })) {
      if (document.hidden) animation.pause();
      else animation.play();
    }
  };
  document.addEventListener('visibilitychange', syncSkyWithVisibility);
  // Spotify may already be hidden (e.g. started minimized)
  syncSkyWithVisibility();
});

// spin the cover art only while playing (works whatever Spotify's language is)
(function syncCoverSpin() {
  const player = window.Spicetify && Spicetify.Player;
  if (!player || !player.addEventListener || !player.isPlaying) {
    setTimeout(syncCoverSpin, 300);
    return;
  }
  const update = () =>
    document.documentElement.classList.toggle('starrynight-playing', !!player.isPlaying());
  // the event can fire before isPlaying() reflects the new state
  player.addEventListener('onplaypause', () => setTimeout(update, 0));
  update();
})();
