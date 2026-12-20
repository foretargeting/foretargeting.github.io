(() => {
  const id = name => document.getElementById("ft-" + name)
  const film = id("film"), media = id("reel"), start = id("start"), seek = id("progress")
  const pause = id("pause"), sound = id("sound"), exit = id("exit")
  if (!film.showModal) return
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
  const key = "ft:film-intro-v11"
  let seen = false, closing = false, intro = false, playId = 0
  try { seen = sessionStorage.getItem(key) === "1" } catch {}
  function icons(button, second) {
    button.querySelectorAll("svg").forEach((svg, i) => svg.toggleAttribute("hidden", i !== Number(second)))
  }
  function sync(){
    const muted = media.muted, paused = media.paused
    sound.querySelector("span").textContent = muted ? "Play music" : "Mute music"
    sound.setAttribute("aria-label", muted ? "Play music" : "Mute music")
    pause.setAttribute("aria-label", paused ? "Play" : "Pause")
    icons(sound, !muted)
    icons(pause, paused)
    if (!paused) start.hidden = true
  }
  function end(){
    if (!film.open || closing) return
    closing = true
    ++playId
    media.pause()
    film.classList.add("ft-closing")
    if (intro) { try { sessionStorage.setItem(key,"1") } catch {} }
    setTimeout(() => {
      film.close()
      document.documentElement.classList.remove("ft-cinema")
      film.classList.remove("ft-closing")
      closing = false
      window.dispatchEvent(new Event("resize"))
    }, reduced ? 0 : 330)
  }
  async function play(){
    const seq = ++playId
    if (media.error) return end()
    try { await media.play() }
    catch {
      if (seq === playId && film.open && !closing && media.paused) start.hidden = false
    }
    sync()
  }
  function show(auto){
    if (film.open || media.error) return
    const vertical = matchMedia("(max-aspect-ratio: 4/5)").matches
    const clip = "static/film/" + (vertical ? "portrait.mp4?v=11" : "foretargeting.mp4?v=11")
    media.poster = "static/film/" + (vertical ? "portrait.jpg?v=11" : "poster.jpg?v=11")
    if (media.getAttribute("src") !== clip) media.src = clip
    intro = auto
    start.hidden = true
    exit.querySelector("span").textContent = auto ? "Skip intro" : "Close"
    media.muted = auto
    media.currentTime = 0
    document.documentElement.classList.add("ft-cinema")
    film.showModal()
    sync()
    play()
  }
  function toggle(){ if(media.paused) play(); else media.pause() }
  function clock(n){ return Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2,"0") }
  function update(){
    const t = media.currentTime, d = media.duration || 92
    seek.value = t
    seek.style.setProperty("--p", 100*t/d + "%")
    id("elapsed").textContent = clock(t) + " / " + clock(d)
    seek.setAttribute("aria-valuetext", clock(t)+" of "+clock(d))
  }
  for (const evt of ["play","pause","volumechange"]) media.addEventListener(evt,sync)
  for (const evt of ["ended","error"]) media.addEventListener(evt,end)
  for (const evt of ["loadedmetadata","timeupdate","seeking"]) media.addEventListener(evt,update)
  media.addEventListener("click",toggle)
  seek.oninput = () => {media.currentTime = +seek.value;update()}
  start.onclick = play
  pause.onclick = toggle
  sound.onclick = () => {media.muted = !media.muted;sync()}
  exit.onclick = end
  film.oncancel = e => {e.preventDefault();end()}
  document.addEventListener("click", e => {
    if (!e.target.closest("#ft-watch") || media.error || e.ctrlKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    show(false)
  })
  if (!seen && !reduced && !location.hash && !navigator.connection?.saveData) show(true)
})()
