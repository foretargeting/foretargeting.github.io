/* Supporting experiments open over the current frame of the walkthrough. */
(() => {
  const section = document.getElementById("retarget");
  if (!section) return;
  const walk = section.querySelector("#rtWalk");
  const selected = (buttons, choice) => {
    for (const button of buttons) {
      button.setAttribute("aria-pressed", button === choice);
      button.classList.toggle("on", button === choice);
    }
  };
  for (const dialog of document.querySelectorAll("dialog.rt-dialog")) {
    const openers = section.querySelectorAll(`[aria-haspopup="dialog"][aria-controls="${dialog.id}"]`);
    const movie = dialog.querySelector(".rt-movie");
    const player = movie && setupPlayer(movie);
    const views = [...dialog.querySelectorAll(".rt-switch button")];
    const showView = choice => {
      selected(views, choice);
      for (const view of views) {
        document.getElementById(view.getAttribute("aria-controls")).hidden = view !== choice;
      }
    };
    for (const choice of views) {
      choice.addEventListener("click", () => {
        showView(choice);
        window.dispatchEvent(new Event("resize"));
      });
    }
    let anchor, opener;
    for (const button of openers) {
      button.addEventListener("click", () => {
        opener = button;
        anchor = button.getBoundingClientRect().top;
        const view = views.find(v => v.getAttribute("aria-controls") === button.dataset.view);
        if (view) showView(view);
        walk.toggleAttribute("inert", true);
        dialog.showModal();
        dialog.scrollTop = 0;
        if (player) player.open(walk.querySelector(".rw-clips .on").dataset.clip);
        window.dispatchEvent(new Event("resize"));
      });
    }
    dialog.querySelector(".ow-x").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right ||
          event.clientY < r.top || event.clientY > r.bottom) dialog.close();
    });
    dialog.addEventListener("close", () => {
      player?.close();
      walk.removeAttribute("inert");
      opener.focus({ preventScroll: true });
      const drift = opener.getBoundingClientRect().top - anchor;
      if (Math.abs(drift) > 1) window.scrollBy({ top: drift, behavior: "instant" });
    });
  }

  // Reuse the same decoded frame for both rows of the narrow comparison.
  function setupPlayer(fig) {
    const video = fig.querySelector("video");
    const clips = [...fig.querySelectorAll(".h5-clips button")];
    const hand = fig.querySelector("select");
    const canvas = fig.querySelector("canvas");
    const ctx = canvas?.getContext("2d");
    const narrow = matchMedia("(max-width: 760px)");
    const play = fig.querySelector(".vla-play");
    const seek = fig.querySelector("input[type=range]");
    const time = fig.querySelector(".vla-time");
    const replay = fig.querySelector(".vla-replay");
    let auto = !FT.reduced, source, frame, seeking = false;
    const stamp = t => "0:" + String(Math.floor(t)).padStart(2, "0");
    const drawPanels = () => {
      if (!ctx || !narrow.matches || video.readyState < 2) return;
      const w = hand ? video.videoWidth / 5 : video.videoHeight * 2;
      const x = hand ? Number(hand.value) * w : video.videoWidth - w;
      ctx.drawImage(video, x, 0, w, video.videoHeight, 0, 0, canvas.width, canvas.height);
    };
    const update = () => {
      if (Number.isFinite(video.duration)) seek.max = video.duration;
      if (!seeking) seek.value = video.currentTime;
      time.textContent = stamp(video.currentTime) + " / " + stamp(+seek.max);
      drawPanels();
    };
    const tick = () => {
      update();
      if (!video.paused) frame = requestAnimationFrame(tick);
    };
    const sync = () => {
      const paused = video.paused;
      play.setAttribute("aria-label", paused ? "Play comparison" : "Pause comparison");
      play.children[0].toggleAttribute("hidden", !paused);
      play.children[1].toggleAttribute("hidden", paused);
      cancelAnimationFrame(frame);
      tick();
    };
    const start = () => video.play().catch(sync);
    const choose = button => {
      const name = button.dataset.k;
      selected(clips, button);
      const path = "static/media/" + (hand ? "hands_" : "opt_") + name;
      if (video.getAttribute("src").split("?")[0] !== path + ".mp4") {
        video.poster = path + ".jpg";
        video.src = path + ".mp4";
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
      video.setAttribute("aria-label", button.textContent + (hand ?
        ". Human recording and retargeted robot hands in simulation." :
        ". Human recording, tracked MANO hand and Wuji Hand 2.2 without and with optimization."));
      if (auto) start();
      else video.preload = "auto";
      update();
    };
    for (const b of clips) b.addEventListener("click", () => choose(b));
    const toggle = () => {
      auto = video.paused;
      if (auto) start();
      else video.pause();
    };
    play.addEventListener("click", toggle);
    video.addEventListener("click", toggle);
    if (!hand) canvas.addEventListener("click", toggle);
    replay.addEventListener("click", () => { video.currentTime = 0; auto = true; start(); });
    seek.addEventListener("input", () => {
      seeking = true;
      video.pause();
      video.currentTime = +seek.value;
    });
    seek.addEventListener("change", () => {
      seeking = false;
      if (auto) start();
    });
    video.addEventListener("play", sync);
    video.addEventListener("pause", sync);
    video.addEventListener("loadeddata", update);
    video.addEventListener("seeked", update);
    narrow.addEventListener("change", drawPanels);
    if (hand) {
      const labels = fig.querySelectorAll(".rt-labels span");
      const selectHand = () => {
        labels.forEach((label, i) => label.classList.toggle("selected", i === +hand.value));
        drawPanels();
      };
      hand.addEventListener("change", selectHand);
      selectHand();
    }
    return {
      open(clip) {
        if (clip !== source) {
          source = clip;
          choose(clips.find(b => b.dataset.k === clip) || clips[0]);
        } else if (auto) start();
        sync();
      },
      close() { video.pause(); seeking = false; }
    };
  }
})();
