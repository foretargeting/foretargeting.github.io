/* A single side-by-side recording keeps both policies on the same frame when seeking. */
(() => {
  const section = document.getElementById("vla");
  if (!section) return;
  // A direct link can land at the top while the earlier interactive figures are sizing.
  const anchor = location.hash;
  if (anchor === "#vla" || anchor === "#rigid-object") {
    const cancel = new AbortController();
    for (const event of ["wheel", "touchstart", "pointerdown", "keydown"]) {
      window.addEventListener(event, () => cancel.abort(), { signal: cancel.signal, passive: true });
    }
    window.addEventListener("load", () => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!cancel.signal.aborted && location.hash === anchor) {
          document.querySelector(anchor)?.scrollIntoView({ behavior: "instant" });
        }
        cancel.abort();
      }));
    }, { once: true });
  }
  const get = selector => section.querySelector(selector);
  const video = get("video"), play = get(".vla-play"), seek = get("input");
  const tasks = get(".vla-tasks"), time = get(".vla-time"), outcome = get("#vla-outcome");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let visible = false, auto = !reduced.matches;
  const stamp = s => "0:" + String(Math.floor(s)).padStart(2, "0");
  function update() {
    const length = Number.isFinite(video.duration) ? video.duration : 0;
    const pos = video.currentTime;
    seek.disabled = !length;
    seek.max = length;
    seek.value = pos;
    seek.setAttribute("aria-valuetext", stamp(pos) + " of " + stamp(length));
    time.textContent = stamp(pos) + " / " + stamp(length);
    play.setAttribute("aria-label", video.paused ? "Play comparison" : "Pause comparison");
    play.firstElementChild.toggleAttribute("hidden", !video.paused);
    play.lastElementChild.toggleAttribute("hidden", video.paused);
  }
  function start() {
    video.play().catch(update);
  }
  function toggle() {
    auto = video.paused;
    if (auto) start();
    else video.pause();
  }
  function syncPlayback() {
    if (!visible || document.hidden) video.pause();
    else if (auto) start();
  }
  for (const event of ["loadedmetadata", "timeupdate", "play", "pause", "emptied"]) {
    video.addEventListener(event, update);
  }
  play.addEventListener("click", toggle);
  video.addEventListener("click", toggle);
  get(".vla-replay").addEventListener("click", () => {
    video.currentTime = 0;
    auto = true;
    start();
  });
  seek.addEventListener("input", () => { video.currentTime = Number(seek.value); });
  tasks.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || button.getAttribute("aria-pressed") === "true") return;
    tasks.querySelector('[aria-pressed="true"]').setAttribute("aria-pressed", "false");
    button.setAttribute("aria-pressed", "true");
    const path = "static/media/egovla/" + button.dataset.clip;
    video.poster = path + ".jpg";
    video.src = path + ".mp4";
    video.setAttribute("aria-label", button.textContent + ". EgoVLA alone on the left and EgoVLA with Foretargeting on the right.");
    outcome.textContent = button.dataset.outcome;
    video.preload = "metadata";
    video.load();
    syncPlayback();
  });
  reduced.addEventListener("change", () => {
    auto = !reduced.matches;
    video.loop = auto;
    if (auto) syncPlayback();
    else video.pause();
  });
  document.addEventListener("visibilitychange", syncPlayback);
  new IntersectionObserver(entries => {
    visible = entries[0].intersectionRatio >= 0.4;
    if (visible) video.preload = "metadata";
    syncPlayback();
  }, { threshold: 0.4 }).observe(video);
  video.loop = auto;
  video.controls = false;
  tasks.hidden = get(".vla-transport").hidden = false;
  update();
})();
