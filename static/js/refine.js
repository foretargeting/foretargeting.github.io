/* Reference refinement in the main walkthrough. The depth curves come from the
   tracked MANO mesh and the solved Wuji pose for the same frame. The mustard
   recording also has an uncorrected servo replay and an illustration of the
   correction at the frame of deepest penetration. */
FT.createRefinement = function (fig, canvas, r, interact) {
  const T = THREE, C = Clay, strip = fig.querySelector(".rf-chart canvas");
  const range = fig.querySelector("input"), tabs = [...fig.querySelectorAll(".rf-views button")];
  const stripLabel = fig.querySelector(".rf-legend strong"), stripLegend = fig.querySelector(".rf-series");
  const TIPS = [4, 8, 12, 16, 20];                        // fingertip landmarks
  let step = 0, t = 0, pt = 0, D, cut = true;
  const recordings = new Map();
  const P_ARROW = 0.85, P_MOVE = 2.2, P_ROBOT = 3, P_HOLD = 3.5;

  const scene = new T.Scene(), camera = new T.PerspectiveCamera(26, 2, 0.01, 20);
  scene.add(new T.HemisphereLight(0xffffff, 0xc9bfb0, 0.62));
  const key = new T.DirectionalLight(0xffffff, 0.9); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.radius = 5; key.shadow.bias = -0.0004;
  Object.assign(key.shadow.camera, { left: -0.3, right: 0.3, top: 0.3, bottom: -0.3 });
  scene.add(key, key.target);
  const lensC = fig.querySelector(".rfx-lens canvas"), lensBox = fig.querySelector(".rfx-lens"), depthBox = fig.querySelector(".rf-depth");
  const probes = [...depthBox.querySelectorAll("[data-probe]")];
  const overlaps = depthBox.querySelectorAll("[clip-path] use");
  const depths = [...depthBox.querySelectorAll("strong")];
  const r2 = lensC ? new T.WebGLRenderer({ canvas: lensC, antialias: true, alpha: true }) : null;
  if (r2) r2.outputEncoding = T.sRGBEncoding;
  const lensCam = new T.PerspectiveCamera(24, 1, 0.005, 5);

  function build(clip, rf, op) {
    const meta = clip.meta, L = meta.layout, N = meta.n, FPS = meta.fps, U = meta.pos_unit, HE = meta.hand_every, HU = meta.hand_unit, side = rf.meta.acting;
    const RL = rf.meta.layout, A = k => RL[k].dtype === "int8" ? new Int8Array(rf.buf, RL[k].offset, RL[k].shape.reduce((a, b) => a * b, 1)) : C.arr(rf.buf, RL[k]);
    const root = new T.Group(); root.rotation.x = -Math.PI / 2;
    const ground = new T.Mesh(new T.PlaneGeometry(3, 3), new T.ShadowMaterial({ opacity: 0.15 })); ground.position.z = -0.001; ground.receiveShadow = true; root.add(ground);
    const NG = meta.parts.length, pa = C.arr(clip.buf, L.poses_p_alton), qa = C.arr(clip.buf, L.poses_q_alton), ref = C.arr(clip.buf, L.ref_object);
    const geo = i => C.geometry(new Float32Array(C.arr(clip.buf, L[`mesh_${i}_v`])), C.arr(clip.buf, L[`mesh_${i}_f`]));
    const handIdx = meta.parts.map((p, i) => p.group === side ? i : -1).filter(i => i >= 0), objIdx = meta.parts.map((p, i) => p.group === "object" ? i : -1).filter(i => i >= 0);
    // the bottle, see-through so the part of the hand inside it shows; its outline drawn on top
    const objMat = new T.MeshStandardMaterial({ color: new T.Color(0xd4b069).convertSRGBToLinear(), roughness: 0.5, transparent: true, opacity: 0.34, depthWrite: false, side: T.DoubleSide });
    const objs = objIdx.map(i => { const m = new T.Mesh(geo(i), objMat); m.renderOrder = 3; root.add(m); return m; });
    // step 2: the bottle as physics moves it under the uncorrected hand, and its next positions as fading copies
    const raw = rf.meta.raw_phys ? Float32Array.from(rf.meta.raw_phys) : null;
    const physMat = new T.MeshStandardMaterial({ color: 0xd93a2b, roughness: 0.55, transparent: true, opacity: 0.45, depthWrite: false, side: T.DoubleSide });
    const heldMat = new T.MeshBasicMaterial({ color: 0xe8941f, wireframe: true, transparent: true, opacity: 0.15, depthWrite: false });
    const held = raw ? objIdx.map(i => { const g = new T.Mesh(geo(i), heldMat); g.renderOrder = 2; g.visible = false; root.add(g); return g; }) : [];
    const robotMat = new T.MeshStandardMaterial({ color: 0x434b57, roughness: 0.42, metalness: 0.2, transparent: true });
    const robot = handIdx.map(i => { const m = new T.Mesh(geo(i), robotMat); m.castShadow = true; root.add(m); return m; });
    const qA = new T.Quaternion(), qB = new T.Quaternion();
    function partAt(i, f, o) {
      f = Math.max(0, Math.min(N - 1.001, f)); const a = Math.floor(f), s = f - a, j = (a * NG + i) * 3, k = ((a + 1) * NG + i) * 3, jq = (a * NG + i) * 4, kq = ((a + 1) * NG + i) * 4;
      o.position.set((pa[j] + (pa[k] - pa[j]) * s) * U, (pa[j + 1] + (pa[k + 1] - pa[j + 1]) * s) * U, (pa[j + 2] + (pa[k + 2] - pa[j + 2]) * s) * U);
      qA.set(qa[jq + 1], qa[jq + 2], qa[jq + 3], qa[jq]).normalize(); qB.set(qa[kq + 1], qa[kq + 2], qa[kq + 3], qa[kq]).normalize(); o.quaternion.copy(qA).slerp(qB, s);
    }
    // the human hand: vertex colours from its depth in the object (skin, turning red inside)
    const HV = C.arr(clip.buf, L[`human_${side}_v`]), NV = HV.length / (L[`human_${side}_v`].shape[0] * 3), NH = L[`human_${side}_v`].shape[0];
    const dep = A("human_depth"), tipsd = A("human_tipsd"), tipnp = A("human_tipnp"), LM = C.arr(clip.buf, L[`human_${side}_lm`]);
    const hg = new T.BufferGeometry(); hg.setAttribute("position", new T.BufferAttribute(new Float32Array(NV * 3), 3));
    hg.setAttribute("color", new T.BufferAttribute(new Float32Array(NV * 3), 3)); hg.setIndex(new T.BufferAttribute(new Uint32Array(C.arr(clip.buf, L[`human_faces_${side}`])), 1));
    const skinMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 });
    const faintMat = new T.MeshStandardMaterial({ color: new T.Color(0xd99a74).convertSRGBToLinear(), roughness: 0.62, transparent: true, opacity: 0.32, depthWrite: false });
    const human = new T.Mesh(hg, skinMat); human.castShadow = true; human.frustumCulled = false; root.add(human);
    const SKIN = new T.Color(0xe0b294).convertSRGBToLinear(), RED = new T.Color(0xd93a2b).convertSRGBToLinear(), col = new T.Color();
    const OPEN = op && { D: new Int16Array(op.buf, op.meta.layout.delta.offset, op.meta.layout.delta.shape.reduce((a, b) => a * b, 1)), dep: new Int8Array(op.buf, op.meta.layout.depth_open.offset, op.meta.layout.depth_open.shape.reduce((a, b) => a * b, 1)), unit: op.meta.unit };
    function humanAt(f, e = 0) {
      const g = Math.max(0, Math.min(NH - 1.001, f / HE)), a = Math.floor(g), s = g - a, p = hg.attributes.position.array, c = hg.attributes.color.array, k = Math.round(g);
      for (let v = 0; v < NV * 3; v++) p[v] = (HV[a * NV * 3 + v] + (HV[(a + 1) * NV * 3 + v] - HV[a * NV * 3 + v]) * s) * HU;
      if (OPEN && e > 0) for (let v = 0; v < NV * 3; v++) p[v] += OPEN.D[k * NV * 3 + v] * OPEN.unit * e;
      for (let v = 0; v < NV; v++) { const d = OPEN && e > 0 ? dep[k * NV + v] * (1 - e) + OPEN.dep[k * NV + v] * e : dep[k * NV + v]; col.copy(SKIN).lerp(RED, d < -1 ? Math.min(1, (-d) / 6) : 0); c[v * 3] = col.r; c[v * 3 + 1] = col.g; c[v * 3 + 2] = col.b; }
      hg.attributes.position.needsUpdate = true; hg.attributes.color.needsUpdate = true; hg.computeVertexNormals();
    }
    // the solve, step 3: green arrows push the parts of the recorded hand inside the bottle out to its surface (the fingers
    // open at their joints), then the Wuji reference takes the hand's place
    const arrowMat = new T.MeshBasicMaterial({ color: 0x16a34a, depthTest: false, transparent: true }), AY = new T.Vector3(0, 1, 0);
    const arrows = Array.from({ length: 6 }, () => {
      const g = new T.Group(), sh = new T.Mesh(new T.CylinderGeometry(0.0011, 0.0011, 1, 10), arrowMat), hd = new T.Mesh(new T.ConeGeometry(0.0032, 0.008, 16), arrowMat);
      sh.renderOrder = hd.renderOrder = 8; g.add(sh, hd); g.userData = { sh, hd }; g.visible = false; root.add(g); return g;
    });
    const av = new T.Vector3(), ad = new T.Vector3();
    function pushArrows(f, e, on) {
      arrows.forEach(a => { a.visible = false; });
      arrowMat.opacity = 1 - Math.max(0, Math.min(1, (e - 0.7) / 0.25));
      if (!on || !OPEN) return;
      const k = Math.round(Math.max(0, Math.min(NH - 1, f / HE))), P = hg.attributes.position.array, ins = [], picked = [];
      for (let v = 0; v < NV; v++) if (dep[k * NV + v] < -4) ins.push(v);
      ins.sort((a, b) => dep[k * NV + a] - dep[k * NV + b]);
      for (const v of ins) { if (picked.length >= arrows.length) break; av.set(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); if (picked.every(q => q.p.distanceTo(av) > 0.012)) picked.push({ v, p: av.clone() }); }
      picked.forEach(({ v, p }, j) => {
        ad.set(OPEN.D[(k * NV + v) * 3], OPEN.D[(k * NV + v) * 3 + 1], OPEN.D[(k * NV + v) * 3 + 2]).multiplyScalar(OPEN.unit);
        const L0 = ad.length() * (1 - e); if (L0 < 0.002) return;
        const g = arrows[j], { sh, hd } = g.userData, Lx = Math.max(0.01, L0 + 0.008), S = Lx - 0.008;
        sh.scale.set(1, S, 1); sh.position.set(0, S / 2, 0); hd.position.set(0, S + 0.004, 0);
        g.position.copy(p); g.quaternion.setFromUnitVectors(AY, ad.normalize()); g.visible = true;
      });
    }
    // the push's ghost: the recorded hand where it was, red and see-through, while the fingers come out of the bottle
    const ghostG = new T.BufferGeometry(); ghostG.setAttribute("position", new T.BufferAttribute(new Float32Array(NV * 3), 3));
    let ghostK = -1;                                  // the ghost keeps only the faces that were inside the bottle at that frame
    const ghostMat = new T.MeshBasicMaterial({ color: 0xd93a2b, transparent: true, opacity: 0, depthWrite: false });
    const ghost = new T.Mesh(ghostG, ghostMat); ghost.renderOrder = 5; ghost.frustumCulled = false; ghost.visible = false; root.add(ghost);
    function ghostAt(f, op) {                         // op 0..1; the ghost and the spot inside the bottle the camera looks at
      ghost.visible = op > 0.01; ghostMat.opacity = 0.6 * op; if (!ghost.visible) return;
      const g = Math.max(0, Math.min(NH - 1, f / HE)), k = Math.round(g), a = ghostG.attributes.position.array;
      for (let v = 0; v < NV * 3; v++) a[v] = HV[k * NV * 3 + v] * HU;
      ghostG.attributes.position.needsUpdate = true;
      if (k !== ghostK) {
        ghostK = k; const F = hg.index.array, keep = [];
        for (let i = 0; i < F.length; i += 3) if (dep[k * NV + F[i]] < -1 && dep[k * NV + F[i + 1]] < -1 && dep[k * NV + F[i + 2]] < -1) keep.push(F[i], F[i + 1], F[i + 2]);
        ghostG.setIndex(keep);
      }
    }
    // the frame the push is shown at: where the recorded hand is deepest in the bottle
    let fStar = 0; { const dhA = A("depth_human"); let lo = 1e9; for (let f = 0; f < dhA.length; f++) if (dhA[f] < lo) { lo = dhA[f]; fStar = f; } }
    // floating fingertips: a dashed line from the tip landmark to the nearest surface point, when 10-40 mm off
    const gapMat = new T.LineDashedMaterial({ color: 0xe8941f, dashSize: 0.004, gapSize: 0.003, depthTest: false, transparent: true });
    const gaps = TIPS.map(() => { const l = new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(), new T.Vector3()]), gapMat); l.renderOrder = 6; root.add(l); return l; });
    function gapsAt(f) {
      const k = Math.round(Math.max(0, Math.min(NH - 1, f / HE)));
      TIPS.forEach((tp, j) => {
        const sd = tipsd[k * 5 + j] * 1e-4, show = step === 0 && sd > 0.01 && sd < 0.04, l = gaps[j];
        l.visible = show; if (!show) return;
        const a = l.geometry.attributes.position, b = (k * 21 + tp) * 3, c = (k * 5 + j) * 3;
        a.setXYZ(0, LM[b] * HU, LM[b + 1] * HU, LM[b + 2] * HU); a.setXYZ(1, tipnp[c] * HU, tipnp[c + 1] * HU, tipnp[c + 2] * HU); a.needsUpdate = true;
        l.computeLineDistances();
      });
    }
    // the view: across the hand onto the bottle, framed on the whole clip
    const box = new T.Box3(), o3 = new T.Object3D();
    for (let f = 0; f < N; f += 6) { C.pose(o3, ref, N, f); box.expandByPoint(o3.position); handIdx.forEach(i => { partAt(i, f, o3); box.expandByPoint(o3.position); }); }
    const c = box.getCenter(new T.Vector3()), center = new T.Vector3(c.x, c.z, -c.y);
    C.pose(o3, ref, N, 0); const o0 = o3.position.clone(); partAt(handIdx[0], 0, o3);
    const AZ = Math.atan2(o3.position.x - o0.x, -(o3.position.y - o0.y)) + 0.9 + Math.PI;   // from the fingers' side, so the part inside the bottle shows through it
    const dh = A("depth_human"), dr = A("depth_ref");
    // the lens looks at the part of the hand inside the bottle: the mean of the vertices more than 3 mm in
    const pv = hg.attributes.position.array;
    function insideAt(f, out) {
      const k = Math.round(Math.max(0, Math.min(NH - 1, f / HE))); let n = 0; out.set(0, 0, 0);
      for (let v = 0; v < NV; v++) if (dep[k * NV + v] < -3) { out.x += pv[v * 3]; out.y += pv[v * 3 + 2]; out.z -= pv[v * 3 + 1]; n++; }
      return n > 8 ? out.multiplyScalar(1 / n) : null;
    }
    function bottleAt(f, m) {                        // step 2: the bottle where physics put it
      const phys = step === 1 && raw;
      m.material = phys ? physMat : objMat;
      C.pose(m, phys ? raw : ref, N, f);
    }
    function heldAt(f) { held.forEach(g => { g.visible = step === 1; if (g.visible) C.pose(g, ref, N, f); }); }
    // step 2's view takes in the hand, the bottle where it should be and the bottle where it is
    const pB = new T.Object3D(), pR = new T.Object3D();
    // how far the bottle in physics is from where the person held it, per frame (mm)
    const off = new Float32Array(N);
    if (raw) for (let f = 0; f < N; f++) { C.pose(pB, raw, N, f); C.pose(pR, ref, N, f); off[f] = pB.position.distanceTo(pR.position) * 1000; }
    return { N, FPS, fStar, dh, dr, off, raw, center, AZ, root, objs, robot, human, handIdx,
      subjects: [...objs, ...held, ...robot, human], partAt, humanAt, gapsAt, insideAt, heldAt,
      bottleAt, pushArrows, robotMat, ghostAt, skinMat, faintMat, hasOpen: !!OPEN,
      deepest: Math.ceil(-Math.min(...dh, ...dr)) };
  }

  function start(name, data) {
    if (D) scene.remove(D.root);
    if (!recordings.has(name)) recordings.set(name, build(...data));
    D = recordings.get(name);
    scene.add(D.root);
    key.target.position.copy(D.center);
    key.position.copy(D.center).add(new T.Vector3(-0.35, 2, 0.55));
    range.max = D.N - 1;
    tabs[1].hidden = !D.raw;
    t = D.fStar;
    setStep(0);
  }
  // Manual comparisons stay at the same frame. Physics begins at the initial grasp.
  function setStep(k, animate = false) {
    step = k;
    tabs.forEach((b, i) => b.setAttribute("aria-pressed", i === k));
    depthBox.hidden = k !== 2;
    lensBox.hidden = k !== 0;
    lensSet = false;
    cut = true;
    D.robot.forEach(m => { m.visible = k === 2; });
    D.human.material = k === 2 ? D.faintMat : D.skinMat;
    D.human.castShadow = k !== 2;
    if (k === 1) t = 0;
    if (animate) t = D.fStar;
    pt = animate ? 0 : P_HOLD;
    stripLabel.textContent = k === 1 ? "Distance from the recorded bottle position" : "Penetration depth";
    stripLegend.hidden = k === 1;
    canvas.setAttribute("aria-label", [
      "Red shows where the tracked hand enters the object. Dashed lines show gaps of 10 to 40 mm.",
      "The uncorrected grasp knocks the bottle away from its recorded position, shown in amber.",
      "The refined Wuji hand moves over a faint outline of the human grasp."
    ][k]);
  }
  tabs.forEach((b, i) => b.addEventListener("click", () => {
    interact(false);
    setStep(i);
  }));
  range.addEventListener("input", () => {
    interact(true);
    pt = P_HOLD;
    t = +range.value;
    cut = true;
    lensSet = false;
  });

  // the depth strip: 0 is the object's surface, down is inside
  function drawStrip() {
    const w = strip.clientWidth, h = strip.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (strip.width !== Math.round(w * dpr) || strip.height !== Math.round(h * dpr)) { strip.width = Math.round(w * dpr); strip.height = Math.round(h * dpr); }
    const x = strip.getContext("2d"); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h);
    const L = 57, R = 6, top = 6, bot = h - 7, X = f => L + (w - L - R) * f / (D.N - 1);
    x.font = "11px " + getComputedStyle(document.body).fontFamily; x.textBaseline = "middle"; x.textAlign = "right";
    const line = (a, color, width, Y, cap) => { x.strokeStyle = color; x.lineWidth = width; x.beginPath(); for (let f = 0; f < D.N; f++) { const y = Y(Math.min(a[f], cap)); f ? x.lineTo(X(f), y) : x.moveTo(X(f), y); } x.stroke(); };
    if (step === 1) {                                // how far the bottle is from where the person held it
      const hi = 400, Y = d => bot - (bot - top) * Math.max(0, Math.min(hi, d)) / hi;
      x.strokeStyle = "rgba(0,0,0,.25)"; x.lineWidth = 1; x.beginPath(); x.moveTo(L, Y(0)); x.lineTo(w - R, Y(0)); x.stroke();
      x.strokeStyle = "rgba(0,0,0,.08)"; x.beginPath(); x.moveTo(L, Y(300)); x.lineTo(w - R, Y(300)); x.stroke();
      x.fillStyle = "#6e6e73"; x.fillText("held", L - 8, Y(0)); x.fillText("30 cm", L - 8, Y(300));
      line(D.off, "#d93a2b", 2, Y, hi);
    } else {                                         // 0 is the bottle's surface, down is inside
      const lo = -D.deepest, hi = 2, Y = d => top + (bot - top) * (hi - Math.max(lo, Math.min(hi, d))) / (hi - lo);
      x.fillStyle = "rgba(217,58,43,.07)"; x.fillRect(L, Y(0), w - L - R, bot - Y(0));
      x.strokeStyle = "rgba(0,0,0,.25)"; x.lineWidth = 1; x.beginPath(); x.moveTo(L, Y(0)); x.lineTo(w - R, Y(0)); x.stroke();
      x.fillStyle = "#6e6e73"; x.fillText("surface", L - 8, Y(0)); x.fillText(D.deepest + " mm", L - 8, Y(lo));
      x.strokeStyle = "rgba(0,0,0,.08)"; x.beginPath(); x.moveTo(L, Y(lo)); x.lineTo(w - R, Y(lo)); x.stroke();
      line(D.dh, step === 0 ? "#d93a2b" : "rgba(217,58,43,.45)", 2, Y, hi);
      line(D.dr, step === 2 ? "#1f7fc2" : "rgba(31,127,194,.45)", 2, Y, hi);
    }
    x.strokeStyle = "#1d1d1f"; x.lineWidth = 1.5; x.beginPath(); x.moveTo(X(t), top - 4); x.lineTo(X(t), bot + 4); x.stroke();
  }

  const dir = new T.Vector3(), lensT = new T.Vector3(), lensAt = new T.Vector3();
  let lensSet = false;

  // Side-view schematic, not a reconstruction of a particular finger. Both
  // distances use the same signed whole-hand minima as the plot below.
  function compareDepth(frame) {
    const scale = 43 / Math.max(1, D.deepest);
    const a = Math.floor(frame), b = Math.min(a + 1, D.N - 1);
    probes.forEach((probe, i) => {
      const samples = i ? D.dr : D.dh;
      const signed = samples[a] + (samples[b] - samples[a]) * (frame - a);
      const depth = Math.max(0, -signed);
      const shift = Math.max(-36, -signed * scale);
      const label = (depth < .05 ? "0" : depth.toFixed(1)) + " mm";
      if (depths[i].textContent !== label) depths[i].textContent = label;
      const transform = `translate(0 ${shift.toFixed(2)})`;
      if (transform !== probe.getAttribute("transform")) {
        probe.setAttribute("transform", transform);
        overlaps[i].setAttribute("transform", transform);
      }
    });
  }
  const fitGrasp = FT.graspCamera(camera);
  function frame(dt, azOff, elOff, tourTime) {
    if (tourTime !== null && step === 0) {
      if (tourTime >= 2.4) setStep(2, true);
      else if (dt) t = D.fStar - Math.min(10, D.fStar) * (1 - tourTime / 2.4);
    }
    const solve = step === 2 && D.hasOpen;
    if (solve && pt < P_HOLD) pt += dt;
    else if (tourTime === null || step !== 0) {
      t += dt * D.FPS * 0.65;
      if (t > D.N - 1) { t = 0; cut = true; lensSet = false; }
    }
    range.value = Math.round(t);
    const index = Math.round(t);
    range.setAttribute("aria-valuetext", step === 1 ? Math.round(D.off[index]) + " mm off target" :
      "Human " + Math.max(0, -D.dh[index]).toFixed(1) + " mm, Wuji " + Math.max(0, -D.dr[index]).toFixed(1) + " mm");
    const tt = t;
    D.objs.forEach(m => D.bottleAt(tt, m)); D.heldAt(tt);
    const sm = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
    const e = solve ? sm((pt - P_ARROW) / (P_MOVE - P_ARROW)) : step === 2 ? 1 : 0, rob = solve ? sm((pt - P_MOVE) / (P_ROBOT - P_MOVE)) : 1;
    D.ghostAt(tt, solve ? sm((pt - P_ARROW) / 0.4) * (1 - sm((pt - P_ROBOT) / 0.7)) : 0);
    if (step === 2) { D.robot.forEach((m, j) => D.partAt(D.handIdx[j], tt, m)); D.robotMat.opacity = rob; D.robotMat.depthWrite = rob > 0.98; D.robot.forEach(m => { m.visible = rob > 0.01; }); }
    if (solve) { D.human.material = rob > 0.35 ? D.faintMat : D.skinMat; D.human.castShadow = rob <= 0.35; }
    D.humanAt(tt, e); D.gapsAt(tt);
    D.pushArrows(tt, e, solve && pt > 0.15 && e < 0.95);
    if (step === 2) compareDepth(tt);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    FT.sizeGrasp(r, w, h);
    // Reserve the right edge for the inset without cropping the grasp.
    const inset = step === 2 ? depthBox : lensBox;
    const vw = step === 1 ? w : w - inset.offsetWidth - Math.round(w * .035);
    camera.aspect = vw / h;
    camera.updateProjectionMatrix();
    const A = D.AZ + azOff, E = Math.max(-0.2, Math.min(1.4, 0.38 + elOff));
    dir.set(Math.cos(E) * Math.sin(A), Math.sin(E), Math.cos(E) * Math.cos(A));
    D.root.updateMatrixWorld(true);
    fitGrasp(dir, D.subjects, Math.min(.36, 61 / h), .09, cut || step === 1);
    cut = false;
    r.setScissorTest(false);
    r.setViewport(0, 0, vw, h);
    r.render(scene, camera);
    // Only raw tracking needs a second 3D view.
    const spot = r2 && step === 0 ? D.insideAt(tt, lensT) : null;
    lensBox.classList.toggle("on", !!spot);
    if (spot && lensC.clientWidth) {
      const lw = lensC.clientWidth;
      FT.sizeGrasp(r2, lw, lw);
      lensAt.lerp(spot, lensSet ? 0.15 : 1); lensSet = true;
      lensCam.position.copy(lensAt).addScaledVector(dir, .16); lensCam.lookAt(lensAt);
      r2.render(scene, lensCam);
    }
    drawStrip();
  }
  return { start, frame };
};
