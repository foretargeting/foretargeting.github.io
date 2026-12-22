/* Hero deck: several Foretargeting runs on two Wuji Hand 2.2 hands, rendered as clay in three.js, one in front and the
   others waiting behind it, blurred. Clicking one brings it forward; the front run plays, then the next comes forward.
   Every take is a real run in simulation: the hands were realized in physics from the plan the BC and the intention
   simulator produced together; amber ghosts are that plan for the object being handled, a moment ahead.
   Data: static/hero/pour.* (tools/export_pour.py) and static/hero/takes/<key>.* (tools/dump_take.py + export_take.py),
   MuJoCo world frame, z up, desk top at z = 0. */
(function () {
  const canvas = document.getElementById("heroGL");
  const stage = document.getElementById("stage3d");
  if (!canvas || !window.THREE) { if (stage) stage.classList.add("no-gl"); return; }
  const T = THREE;
  const V = "20261213t";

  const TAKES = [
    { key: "pour", url: "static/hero/pour", title: "Put the apple in the bowl, then pour",
      caption: "In simulation, two Wuji Hand 2.2 hands execute the plan that our BC policy and intention simulator produce together: the apple into the bowl, then a pour." },
    { key: "books", url: "static/hero/takes/books", daz: 1.4, zoom: 0.88 },
    { key: "bulb", url: "static/hero/takes/bulb", hold: 2.6 },
    { key: "writing", url: "static/hero/takes/writing" },
    { key: "spray", url: "static/hero/takes/spray" },
    { key: "tomato", url: "static/hero/takes/tomato", daz: 0.8, zoom: 1.08, stack: ["cut_tomato", "object"] }
  ];
  const GHOSTS = [0.35, 0.7, 1.05];            // seconds ahead
  const HOLD = 1.0;                             // rest on the last frame before the next take
  const ui = { key: document.getElementById("ghostWhat"), label: stage.querySelector(".take-label") };

  let renderer;
  try {
    renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  } catch (e) { stage.classList.add("no-gl"); return; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputEncoding = T.sRGBEncoding;
  renderer.toneMapping = T.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(26, 1, 0.01, 20);
  scene.add(new T.HemisphereLight(0xffffff, 0xc9bfb0, 0.62));
  const key = new T.DirectionalLight(0xffffff, 0.95);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 6;
  key.shadow.bias = -0.0004;
  key.shadow.camera.left = key.shadow.camera.bottom = -0.8;
  key.shadow.camera.right = key.shadow.camera.top = 0.8;
  key.shadow.camera.updateProjectionMatrix();
  scene.add(key, key.target);
  const rim = new T.DirectionalLight(0xfff1df, 0.35);
  rim.position.set(1.2, 0.6, -1.0);
  scene.add(rim);
  const ground = new T.Mesh(new T.PlaneGeometry(6, 6), new T.ShadowMaterial({ opacity: 0.16 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.001;
  ground.receiveShadow = true;
  scene.add(ground);

  const ghostMat = GHOSTS.map((_, i) => new T.MeshStandardMaterial({
    color: 0xf2a93b, emissive: 0xf2a93b, emissiveIntensity: 0.35, roughness: 0.6, side: T.DoubleSide,
    transparent: true, opacity: 0.4 - i * 0.11, depthWrite: false
  }));
  const trailMat = new T.LineBasicMaterial({ color: 0x8592a6, transparent: true, opacity: 0.4 });
  const aheadMat = new T.LineBasicMaterial({ color: 0xf2a93b, transparent: true, opacity: 0.95 });
  const matCache = {};
  function clay(hex, alpha, hand) {
    const k = hex + "/" + alpha + "/" + (hand ? 1 : 0);
    if (!matCache[k]) {
      matCache[k] = new T.MeshStandardMaterial({ color: new T.Color(hex), roughness: hand ? 0.42 : 0.55, metalness: hand ? 0.2 : 0,
        side: T.DoubleSide, transparent: alpha < 0.95, opacity: alpha < 0.95 ? Math.max(0.3, alpha) : 1, depthWrite: alpha >= 0.95 });
    }
    return matCache[k];
  }
  const POUR_COLORS = { apple: "#c9573f", bowl: "#ebe4d8" };

  function arr(buf, L) {
    const n = L.shape.reduce((a, b) => a * b, 1);
    const C = { int16: Int16Array, uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array, float32: Float32Array }[L.dtype];
    return new C(buf, L.offset, n);
  }
  const fetchTake = (t, k) => Promise.all([
    fetch(`${t.url}.json?v=${V}`).then(r => { if (!r.ok) throw r.status; return r.json(); }),
    fetch(`${t.url}.bin?v=${V}`).then(r => { if (!r.ok) throw r.status; return r.arrayBuffer(); })
  ]).catch(e => { if (k > 0) return new Promise(res => setTimeout(res, 1500)).then(() => fetchTake(t, k - 1)); throw e; });

  // ---------------------------------------------------------------- a take: one run, its own group in the scene
  const qa = new T.Quaternion(), qb = new T.Quaternion(), qg = new T.Quaternion(), vg = new T.Vector3();
  function makeTake(def, meta, buf) {
    const L = meta.layout, U = meta.pos_unit;
    const take = { def, group: new T.Group(), title: def.title || meta.title, caption: def.caption || meta.caption };
    take.group.rotation.x = -Math.PI / 2;      // MuJoCo world (z up) -> three (y up)
    take.group.visible = false;
    scene.add(take.group);

    // ---- the two formats, read into one shape: dynamic parts (int16 per frame), static parts, slot plans, ghosts
    let parts, dynP, dynQ, nd, stat, plans = {}, ghostDefs = {}, active, n, fps, speed = 1, what;
    if (meta.segments) {                       // the pour (tools/export_pour.py): one segment, every part moves
      const k = 0; n = meta.segments[k].n; fps = meta.fps;
      dynP = arr(buf, L[`poses_p_${k}`]); dynQ = arr(buf, L[`poses_q_${k}`]); nd = meta.parts.length;
      parts = meta.parts.map((p, i) => ({ mesh: i, color: POUR_COLORS[p.group] || "#434b57", alpha: 1,
        hand: p.group === "left" || p.group === "right", moves: true, slot: i }));
      const plan = arr(buf, L[`plan_${k}`]), act = arr(buf, L[`active_${k}`]);
      // the pour's plan is already the ghost mesh's pose; split it by slot
      ["object", "container"].forEach((s, j) => {
        const P = new Float32Array(n * 7);
        for (let f = 0; f < n; f++) for (let c = 0; c < 7; c++) P[f * 7 + c] = plan[f * 7 + c];
        plans[s] = P; ghostDefs[s] = [{ part: meta.ghost_part[j], gofs: [0, 0, 0, 1, 0, 0, 0] }];
      });
      active = act; what = ["apple", "bowl"]; stat = new Float32Array(0);
    } else {
      n = meta.n; fps = meta.fps; speed = meta.speed || 1; parts = meta.parts;
      nd = parts.filter(p => p.moves).length;
      dynP = arr(buf, L.dyn_p); dynQ = arr(buf, L.dyn_q); stat = arr(buf, L.static);
      ["object", "container"].forEach(s => { if (L[`plan_${s}`]) plans[s] = arr(buf, L[`plan_${s}`]); });
      ghostDefs = meta.ghost; active = arr(buf, L.active);
      what = Array.isArray(meta.what) ? meta.what : [meta.what, meta.what];
    }
    take.n = n; take.fps = fps; take.speed = speed; take.what = what;
    take.end = (n - 1) / fps;

    // ---- meshes
    const geos = {};
    const geo = i => {
      if (!geos[i]) {
        const g = new T.BufferGeometry();
        g.setAttribute("position", new T.BufferAttribute(new Float32Array(arr(buf, L[`mesh_${i}_v`])), 3));
        const f = arr(buf, L[`mesh_${i}_f`]);
        g.setIndex(new T.BufferAttribute(f instanceof Uint32Array ? f : new Uint32Array(f), 1));
        g.computeVertexNormals();
        geos[i] = g;
      }
      return geos[i];
    };
    take.meshes = parts.map(p => {
      const m = new T.Mesh(geo(p.mesh), clay(p.color, p.alpha == null ? 1 : p.alpha, p.hand));
      m.castShadow = (p.alpha == null || p.alpha > 0.5);
      take.group.add(m);
      return m;
    });
    // parts drawn on top of each other (stacked tomato slices): a fixed order, so the surface reads clean, not speckled
    if (def.stack) {
      let k = 0;
      parts.forEach((p, i) => {
        if (!def.stack.some(n => (p.body || "").startsWith(n))) return;
        const m = take.meshes[i];
        m.material = m.material.clone();
        m.material.polygonOffset = true;
        m.material.polygonOffsetFactor = -1.5 * k; m.material.polygonOffsetUnits = -4 * k;
        k++;
      });
    }
    parts.forEach((p, i) => {
      if (p.moves) return;
      const s = p.slot * 7, m = take.meshes[i];
      m.position.set(stat[s], stat[s + 1], stat[s + 2]);
      m.quaternion.set(stat[s + 4], stat[s + 5], stat[s + 6], stat[s + 3]);
    });

    // ---- ghosts: copies of the handled slot's meshes
    take.slots = Object.keys(plans).filter(s => ghostDefs[s] && ghostDefs[s].length);
    take.ghosts = {};
    take.slots.forEach(s => {
      take.ghosts[s] = GHOSTS.map((_, k) => ghostDefs[s].map(gd => {
        const m = new T.Mesh(geo(parts[gd.part].mesh), ghostMat[k]);
        m.visible = false;
        take.group.add(m);
        return m;
      }));
    });
    const slotCode = s => (s === "object" ? 0 : 1);

    // ---- task marks: ink dots on the board, dirt cells that the sponge wipes away
    take.marks = [];
    if (meta.marks && meta.marks.ink) {
      const pos = arr(buf, L.ink_pos), count = arr(buf, L.ink_count), N = pos.length / 3;
      const r = meta.marks.ink.radius;
      const im = new T.InstancedMesh(new T.CylinderGeometry(r, r, 0.0012, 10), new T.MeshStandardMaterial({ color: meta.marks.ink.color, roughness: 0.7 }), N);
      const o = new T.Object3D();
      for (let i = 0; i < N; i++) { o.position.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); o.rotation.set(Math.PI / 2, 0, 0); o.updateMatrix(); im.setMatrixAt(i, o.matrix); }
      im.count = 0; im.frustumCulled = false;
      take.group.add(im);
      take.marks.push(f => { im.count = count[Math.min(n - 1, f)]; });
    }
    if (meta.marks && meta.marks.stain) {
      const pos = arr(buf, L.stain_pos), al = arr(buf, L.stain_alpha), N = pos.length / 3;
      const r = meta.marks.stain.radius;
      const im = new T.InstancedMesh(new T.CylinderGeometry(r, r, 0.0008, 12),
        new T.MeshStandardMaterial({ color: meta.marks.stain.color, roughness: 0.9, transparent: true, opacity: 0.75, depthWrite: false }), N);
      im.frustumCulled = false;
      take.group.add(im);
      const o = new T.Object3D();
      let lastF = -1;
      take.marks.push(f => {
        f = Math.min(n - 1, f);
        if (f === lastF) return; lastF = f;
        for (let i = 0; i < N; i++) {
          const s = al[f * N + i] / 255;
          o.position.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); o.rotation.set(Math.PI / 2, 0, 0);
          o.scale.set(Math.max(0.001, s), 1, Math.max(0.001, s)); o.updateMatrix(); im.setMatrixAt(i, o.matrix);
        }
        im.instanceMatrix.needsUpdate = true;
      });
    }

    if (meta.marks && meta.marks.wet) {             // water the spray leaves on the table
      const pos = arr(buf, L.wet_pos), al = arr(buf, L.wet_alpha), N = pos.length / 3, r = meta.marks.wet.radius;
      const im = new T.InstancedMesh(new T.CylinderGeometry(r, r, 0.0006, 12),
        new T.MeshStandardMaterial({ color: meta.marks.wet.color, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.55, depthWrite: false }), N);
      im.frustumCulled = false; im.renderOrder = 1;
      take.group.add(im);
      const o = new T.Object3D(); let lastF = -1;
      take.marks.push(f => {
        f = Math.min(n - 1, f); if (f === lastF) return; lastF = f;
        for (let i = 0; i < N; i++) {
          const s = al[f * N + i] / 255;
          o.position.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2] + 0.0004); o.rotation.set(Math.PI / 2, 0, 0);
          o.scale.set(Math.max(0.001, s), 1, Math.max(0.001, s)); o.updateMatrix(); im.setMatrixAt(i, o.matrix);
        }
        im.instanceMatrix.needsUpdate = true;
      });
    }
    if (meta.marks && meta.marks.drops) {           // the spray in flight
      const P = arr(buf, L.drops_pos), al = arr(buf, L.drops_alpha), N = L.drops_alpha.shape[1], r = meta.marks.drops.radius;
      const im = new T.InstancedMesh(new T.SphereGeometry(r, 8, 6),
        new T.MeshStandardMaterial({ color: meta.marks.drops.color, emissive: meta.marks.drops.color, emissiveIntensity: 0.25, roughness: 0.1, transparent: true, opacity: 0.6, depthWrite: false }), N);
      im.frustumCulled = false;
      take.group.add(im);
      const o = new T.Object3D(); let lastF = -1;
      take.marks.push(f => {
        f = Math.min(n - 1, f); if (f === lastF) return; lastF = f;
        for (let i = 0; i < N; i++) {
          const k = f * N + i, s = al[k] / 255, j = k * 3;
          o.position.set(P[j] * U, P[j + 1] * U, P[j + 2] * U);
          o.scale.setScalar(s > 0.01 ? Math.min(1.4, 0.5 + 5 * s) : 0.0001); o.updateMatrix(); im.setMatrixAt(i, o.matrix);
        }
        im.instanceMatrix.needsUpdate = true;
      });
    }

    // ---- a lamp that lights once the bulb is in: warm glass, a halo and a real light on the scene
    take.glow = null;
    if (meta.glow) {
      const ms = meta.glow.parts.map(i => { const m = take.meshes[i]; m.material = m.material.clone(); return m; });
      const base = ms.map(m => ({ c: m.material.color.clone(), e: m.material.emissive.clone(), o: m.material.opacity, t: m.material.transparent }));
      const warm = new T.Color(0xffb02e);
      const light = new T.PointLight(0xffb85c, 0, 0.9, 2);
      const cv = document.createElement("canvas"); cv.width = cv.height = 128;
      const g = cv.getContext("2d"), rg = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      rg.addColorStop(0, "rgba(255,200,90,1)"); rg.addColorStop(0.3, "rgba(255,180,60,0.62)"); rg.addColorStop(0.65, "rgba(255,180,60,0.22)"); rg.addColorStop(1, "rgba(255,180,70,0)");
      g.fillStyle = rg; g.fillRect(0, 0, 128, 128);
      const halo = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(cv), transparent: true, depthWrite: false, depthTest: false }));
      halo.scale.set(0.38, 0.38, 1); halo.renderOrder = 5;
      take.group.add(light, halo);
      const from = meta.glow.from / fps;
      take.glow = t => {
        const k = Math.max(0, Math.min(1, (t - from) / 0.35));
        ms.forEach((m, i) => {
          m.material.color.copy(base[i].c).lerp(warm, 0.9 * k);
          m.material.emissive.copy(base[i].e).lerp(warm, k);
          m.material.emissiveIntensity = 1.8;
          if (base[i].t) m.material.opacity = base[i].o + (0.92 - base[i].o) * k;
        });
        const c = new T.Box3().setFromObject(ms[0]).getCenter(new T.Vector3());
        take.group.worldToLocal(c);
        light.position.copy(c); halo.position.copy(c);
        light.intensity = 2.4 * k; halo.visible = k > 0; halo.material.opacity = k;
      };
    }

    // ---- the uncut tomato as one smooth skin (the hull of the pieces still on the board) instead of stacked slices
    take.whole = null;
    if (meta.whole) {
      const W = meta.whole, mat = clay(W.color, 1, false);
      const stages = W.stages.map(st => {
        const m = new T.Mesh(geo(st.mesh), mat); m.castShadow = true; m.visible = false; take.group.add(m);
        return { m, t0: st.from / fps, hide: st.hide };
      });
      take.whole = t => {
        let cur = stages[0];
        stages.forEach(st => { if (t >= st.t0) cur = st; });
        const ref = take.meshes[W.ref];
        stages.forEach(st => { st.m.visible = st === cur; });
        cur.m.position.copy(ref.position); cur.m.quaternion.copy(ref.quaternion);
        W.stages[0].hide.forEach(i => { take.meshes[i].visible = !cur.hide.includes(i); });
      };
    }

    // ---- cut slices tipping over, one each time the blade reaches the board (drawn here; the sim keeps the slices
    // welded together)
    take.fall = null;
    if (meta.fall) {
      const qf = new T.Quaternion(), v = new T.Vector3();
      const cuts = [].concat(meta.fall).map(F => {
        const ax = new T.Vector3().fromArray(F.axis).normalize();
        return { F, t0: F.frame / fps, piv: new T.Vector3().fromArray(F.pivot), ax,
                 slide: new T.Vector3(0, 0, 1).cross(ax).negate() };   // the fall direction (axis = up x dir)
      });
      take.fall = t => cuts.forEach(c => {
        const u = Math.max(0, Math.min(1, (t - c.t0) / 0.5));
        if (u <= 0) return;
        // falls faster and faster, then a small bounce as it lands, and slides off a little
        const k = u < 0.8 ? Math.pow(u / 0.8, 2) : 1 - 0.06 * Math.sin((u - 0.8) / 0.2 * Math.PI);
        qf.setFromAxisAngle(c.ax, c.F.angle * k);
        c.F.parts.forEach(i => {
          const m = take.meshes[i];
          v.copy(m.position).sub(c.piv).applyQuaternion(qf);
          m.position.copy(c.piv).add(v).addScaledVector(c.slide, (c.F.slide || 0.014) * Math.min(1, u * 1.3));
          m.quaternion.premultiply(qf);
        });
      });
    }

    // ---- the handled object's realized path and the plan just ahead
    const firstPart = s => ghostDefs[s][0].part;
    take.paths = {};
    take.slots.forEach(s => {
      const i = firstPart(s), p = [];
      if (!parts[i].moves) { take.paths[s] = p; return; }
      const d = parts[i].slot;
      for (let f = 0; f < n; f++) if (active[f] === slotCode(s)) { const j = (f * nd + d) * 3; p.push(new T.Vector3(dynP[j] * U, dynP[j + 1] * U, dynP[j + 2] * U)); }
      take.paths[s] = p;
    });
    take.trail = new T.Line(new T.BufferGeometry(), trailMat);
    take.aheadGeo = new T.BufferGeometry().setAttribute("position", new T.BufferAttribute(new Float32Array(32 * 3), 3));
    take.ahead = new T.Line(take.aheadGeo, aheadMat);
    take.group.add(take.trail, take.ahead);

    // ---- framing: what the objects do, from the desk up to the working hands; the camera sits opposite the hands
    const box = new T.Box3(), hands = new T.Vector3(); let nh = 0;
    const tmp = new T.Vector3();
    take.slots.forEach(s => take.paths[s].forEach(p => box.expandByPoint(p)));
    const obj = new T.Vector3();
    for (let f = 0; f < n; f += 3) {
      const s = active[f] === 0 ? "object" : active[f] === 1 ? "container" : null;
      const op = s && take.slots.includes(s) && parts[firstPart(s)].moves ? parts[firstPart(s)].slot : -1;
      if (op >= 0) obj.set(dynP[(f * nd + op) * 3] * U, dynP[(f * nd + op) * 3 + 1] * U, dynP[(f * nd + op) * 3 + 2] * U);
      parts.forEach((p, i) => {
        if (!p.moves || !p.hand) return;
        const j = (f * nd + p.slot) * 3; tmp.set(dynP[j] * U, dynP[j + 1] * U, dynP[j + 2] * U);
        // the camera faces the hand at work; that hand stays in frame too
        if (op >= 0 && tmp.distanceTo(obj) < 0.2) { hands.add(tmp); nh++; if (!meta.segments) box.expandByPoint(tmp); }
      });
    }
    if (box.isEmpty()) box.expandByPoint(new T.Vector3());
    box.expandByPoint(new T.Vector3(box.min.x, box.min.y, 0)).expandByPoint(new T.Vector3(box.max.x, box.max.y, 0.28));
    const c = box.getCenter(new T.Vector3());
    take.center = new T.Vector3(c.x, c.z, -c.y);
    take.radius = Math.max(0.22, Math.min(0.36, box.getSize(new T.Vector3()).length() * 0.5 + (meta.segments ? 0.06 : 0.03)));
    hands.divideScalar(Math.max(1, nh));
    const hx = hands.x, hz = -hands.y;
    take.az = meta.segments ? 2.85 : Math.atan2(take.center.x - hx, take.center.z - hz) + 0.25;
    take.el = 0.38 + (def.del || 0);
    take.az += def.daz || 0;
    take.zoom = def.zoom || 1;

    // ---- poses at clip time t
    const frameOf = t => Math.max(0, Math.min(n - 1.001, t * fps));
    take.frameOf = frameOf;
    function partAt(t, p, obj) {
      const f = frameOf(t), a = Math.floor(f), s = f - a, d = p.slot;
      const j = (a * nd + d) * 3, k = ((a + 1) * nd + d) * 3, jq = (a * nd + d) * 4, kq = ((a + 1) * nd + d) * 4;
      obj.position.set((dynP[j] + (dynP[k] - dynP[j]) * s) * U, (dynP[j + 1] + (dynP[k + 1] - dynP[j + 1]) * s) * U, (dynP[j + 2] + (dynP[k + 2] - dynP[j + 2]) * s) * U);
      qa.set(dynQ[jq + 1], dynQ[jq + 2], dynQ[jq + 3], dynQ[jq]).normalize();
      qb.set(dynQ[kq + 1], dynQ[kq + 2], dynQ[kq + 3], dynQ[kq]).normalize();
      obj.quaternion.copy(qa).slerp(qb, s);
    }
    function planAt(t, s, gd, obj) {
      const P = plans[s], f = frameOf(t), a = Math.floor(f), w = f - a, j = a * 7, k = (a + 1) * 7;
      obj.position.set(P[j] + (P[k] - P[j]) * w, P[j + 1] + (P[k + 1] - P[j + 1]) * w, P[j + 2] + (P[k + 2] - P[j + 2]) * w);
      qa.set(P[j + 4], P[j + 5], P[j + 6], P[j + 3]); qb.set(P[k + 4], P[k + 5], P[k + 6], P[k + 3]);
      obj.quaternion.copy(qa).slerp(qb, w);
      const g = gd.gofs;                       // the mesh sits in the slot body at its geom offset
      vg.set(g[0], g[1], g[2]).applyQuaternion(obj.quaternion);
      obj.position.add(vg);
      qg.set(g[4], g[5], g[6], g[3]);
      obj.quaternion.multiply(qg);
    }
    const activeAt = t => active[Math.round(frameOf(t))];
    let shown = null;
    take.pose = (t, opts) => {
      parts.forEach((p, i) => { if (p.moves) partAt(t, p, take.meshes[i]); });
      if (take.whole) take.whole(t);
      if (take.fall) take.fall(t);
      if (take.glow) { take.group.updateMatrixWorld(true); take.glow(t); }
      const f = Math.round(frameOf(t));
      take.marks.forEach(fn => fn(f));
      const code = activeAt(t), s = code === 0 ? "object" : code === 1 ? "container" : null;
      take.slots.forEach(x => take.ghosts[x].forEach(set => set.forEach(m => { if (x !== s) m.visible = false; })));
      const live = s && take.ghosts[s] && opts.ghosts > 0;
      if (s && take.ghosts[s]) {
        const now = take.meshes[firstPart(s)];
        GHOSTS.forEach((d, k) => {
          const ta = Math.min(take.end, t + d), on = live && activeAt(ta) === code;
          take.ghosts[s][k].forEach((m, gi) => { planAt(ta, s, ghostDefs[s][gi], m); m.visible = on; });
          if (on && take.ghosts[s][k][0].position.distanceTo(now.position) < 0.008) take.ghosts[s][k].forEach(m => { m.visible = false; });
        });
      }
      if (shown !== s) {
        shown = s;
        take.trail.geometry.setFromPoints(s ? take.paths[s] : []);
        take.ahead.visible = !!s;
      }
      if (s) {
        const P = plans[s], pts = take.aheadGeo.attributes.position.array, f0 = Math.round(frameOf(t)), g0 = ghostDefs[s][0];
        for (let i = 0; i < 32; i++) {
          const ff = Math.round(frameOf(t + (i / 31) * GHOSTS[2])), h = active[ff] === code ? ff : f0;
          // the line follows the mesh's centre (body + its offset)
          qa.set(P[h * 7 + 4], P[h * 7 + 5], P[h * 7 + 6], P[h * 7 + 3]);
          vg.set(g0.gofs[0], g0.gofs[1], g0.gofs[2]).applyQuaternion(qa);
          pts[i * 3] = P[h * 7] + vg.x; pts[i * 3 + 1] = P[h * 7 + 1] + vg.y; pts[i * 3 + 2] = P[h * 7 + 2] + vg.z;
        }
        take.aheadGeo.attributes.position.needsUpdate = true;
      }
      return s;
    };
    take.whatOf = s => (s === "object" ? what[0] : what[1]);
    return take;
  }

  // ---------------------------------------------------------------- the deck: cards behind the stage
  const deck = document.createElement("div");
  deck.className = "deck";
  deck.setAttribute("role", "group");
  deck.setAttribute("aria-label", "More Foretargeting runs: choose one to bring it forward");
  stage.insertBefore(deck, canvas);
  const cards = {};                              // key -> button
  const takes = {};                              // key -> take, once loaded
  const order = TAKES.map(t => t.key);
  let front = "pour";

  // a still of a take, rendered once with the stage's own renderer, for its card
  function still(take) {
    const w = 560, h = 400, size = renderer.getSize(new T.Vector2()), pr = renderer.getPixelRatio();
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    const cam = camera.clone(); cam.aspect = w / h; cam.clearViewOffset(); cam.fov = 26; cam.updateProjectionMatrix();
    Object.values(takes).forEach(t => { t.group.visible = t === take; });
    const tc = take.end * 0.42;
    take.pose(tc, { ghosts: 0 });
    take.trail.visible = take.ahead.visible = false;
    place(cam, take, take.az + 0.15, take.el + 0.08, 0.74);
    renderer.render(scene, cam);
    const url = canvas.toDataURL("image/png");
    take.trail.visible = take.ahead.visible = true;
    renderer.setPixelRatio(pr);
    renderer.setSize(size.x, size.y, false);
    Object.values(takes).forEach(t => { t.group.visible = t.def.key === front; });
    return url;
  }
  function addCard(take) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "deck-card";
    b.dataset.k = take.def.key;
    b.setAttribute("aria-label", `Bring forward: ${take.title}`);
    b.innerHTML = `<img alt="" draggable="false"><span class="deck-name">${take.title}</span>`;
    b.querySelector("img").src = still(take);
    b.addEventListener("click", () => bring(take.def.key, b));
    deck.appendChild(b);
    cards[take.def.key] = b;
    layout();
    requestAnimationFrame(() => b.classList.add("in"));
  }
  // the cards wait around the stage at different depths: nearer ones bigger and sharper
  const SLOTS = [
    { x: 15, y: 20, s: 1, z: 1 }, { x: 85, y: 26, s: 1, z: 1 },
    { x: 16, y: 83, s: 0.8, z: 2 }, { x: 84, y: 74, s: 0.8, z: 2 },
    { x: 10, y: 53, s: 0.8, z: 2 }
  ];
  function layout() {
    const back = order.filter(k => k !== front && cards[k]);
    back.forEach((k, i) => {
      const s = SLOTS[i % SLOTS.length], b = cards[k];
      b.style.setProperty("--x", s.x + "%");
      b.style.setProperty("--y", s.y + "%");
      b.style.setProperty("--s", s.s);
      b.dataset.depth = s.z;
      b.style.setProperty("--d", (i * 0.7).toFixed(2) + "s");
    });
    if (cards[front]) { cards[front].classList.add("gone"); cards[front].dataset.depth = 0; }
    order.forEach(k => { if (k !== front && cards[k]) cards[k].classList.remove("gone"); });
  }

  // ---------------------------------------------------------------- switching
  let t = 0, cur = null, fadeT = 1, switching = false, userPicked = false;
  function setFront(k) {
    front = k;
    cur = takes[k];
    Object.values(takes).forEach(x => { x.group.visible = x === cur; });
    t = 0;
    dragAz = 0; dragEl = 0;
    if (ui.label) ui.label.textContent = cur.caption;
    stage.dataset.take = k;
    layout();
  }
  function bring(k, card) {
    if (switching || k === front || !takes[k]) return;
    userPicked = true;
    switching = true;
    // the card flies to the middle and grows while the front run fades out; then the new run fades in where it landed
    if (card) {
      const r = stage.getBoundingClientRect(), c = card.getBoundingClientRect();
      card.style.setProperty("--fly-x", (r.left + r.width / 2 - (c.left + c.width / 2)) + "px");
      card.style.setProperty("--fly-y", (r.top + r.height * 0.45 - (c.top + c.height / 2)) + "px");
      card.classList.add("fly");
    }
    stage.classList.add("swap");
    setTimeout(() => {
      setFront(k);
      if (card) card.classList.remove("fly");
      stage.classList.remove("swap");
      switching = false;
    }, FT.reduced ? 0 : 520);
  }
  function next() {
    const ready = order.filter(k => takes[k]);
    if (ready.length < 2) { t = 0; return; }
    const k = ready[(ready.indexOf(front) + 1) % ready.length];
    bring(k, cards[k]);
  }

  // ---------------------------------------------------------------- interaction and the loop
  let dragAz = 0, dragEl = 0, dragging = null, ghostBoost = 1, ghostBoostT = 1;
  canvas.addEventListener("pointerdown", e => { dragging = { x: e.clientX, y: e.clientY, az: dragAz, el: dragEl }; canvas.setPointerCapture(e.pointerId); stage.classList.add("dragging"); });
  canvas.addEventListener("pointermove", e => {
    if (!dragging) return;
    dragAz = dragging.az - (e.clientX - dragging.x) * 0.008;
    dragEl = Math.max(-0.3, Math.min(0.85, dragging.el + (e.clientY - dragging.y) * 0.006));
  });
  const endDrag = () => { dragging = null; stage.classList.remove("dragging"); };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  window.FTHero = {
    take: () => {},
    ghosts: on => { ghostBoostT = on ? 1.8 : 1; },
    view: (a, e) => { dragAz = a; dragEl = e; },
    bring: k => bring(k, cards[k]),
    takes
  };

  // Leave room for the side thumbnails on narrow phones.
  const PHONE_BACK = 1.36;
  function place(cam, take, a, e, back) {
    const dist = take.radius / Math.sin((cam.fov * Math.PI / 180) / 2) * back * (canvas.clientWidth <= 640 ? 1 : take.zoom);
    const c = take.center;
    cam.position.set(c.x + dist * Math.cos(e) * Math.sin(a), c.y + dist * Math.sin(e), c.z + dist * Math.cos(e) * Math.cos(a));
    cam.lookAt(c);
    key.target.position.copy(c);
    key.position.copy(c).add(new T.Vector3(-0.35, 2.0, 0.55));
  }
  function resize() {
    const r = canvas.getBoundingClientRect();
    renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / r.height;
    const lift = Math.min(70, r.height * 0.14);
    camera.setViewOffset(r.width, r.height + lift, 0, lift, r.width, r.height);
    camera.fov = r.width < 520 ? 34 : 26;
    camera.updateProjectionMatrix();
  }
  window.addEventListener("resize", resize);
  resize();
  const reduced = FT.reduced;
  let visible = true, last = null;
  new IntersectionObserver(es => { visible = es[0].isIntersecting; last = null; }, { rootMargin: "60px" }).observe(stage);

  function draw(s, dt) {
    if (!cur) return;
    if (!reduced && !switching) t += dt * cur.speed;
    if (t >= cur.end + (cur.def.hold || HOLD) * cur.speed) { if (!reduced) next(); t = Math.min(t, cur.end); }
    const tc = Math.min(t, cur.end);
    const fade = Math.min(1, tc / 0.4) * Math.min(1, (cur.end + (cur.def.hold || HOLD) * cur.speed - t) / 0.5);
    ghostBoost += (ghostBoostT - ghostBoost) * Math.min(1, dt * 4);
    const slot = cur.pose(tc, { ghosts: tc < cur.end ? 1 : 0 });
    ghostMat.forEach((m, i) => { m.opacity = Math.min(0.85, (0.4 - i * 0.11) * ghostBoost) * fade; });
    trailMat.opacity = 0.4 * fade;
    aheadMat.opacity = (tc < cur.end ? 0.95 : 0) * fade;
    if (ui.key && slot) ui.key.textContent = cur.whatOf(slot);
    const a = cur.az + dragAz + (reduced ? 0 : 0.18 * Math.sin(s * 0.19)), e = cur.el + dragEl;
    place(camera, cur, a, e, camera.aspect < 1.1 ? (canvas.clientWidth <= 640 ? Math.max(PHONE_BACK, 1.56 / camera.aspect) : 1.6) : 0.98);
    renderer.render(scene, camera);
  }
  function frame(now) {
    requestAnimationFrame(frame);
    if (!visible || document.hidden) return;
    const s = now / 1000, dt = last == null ? 0 : Math.min(0.05, s - last);
    last = s;
    draw(s, dt);
  }
  window.FTHero.renderAt = (sec, k) => { if (k && takes[k]) setFront(k); t = sec; draw(performance.now() / 1000, 0); };

  // ---------------------------------------------------------------- load: the pour first, then the others behind it
  fetchTake(TAKES[0], 2).then(([meta, buf]) => {
    takes.pour = makeTake(TAKES[0], meta, buf);
    window.FTHero.meta = meta;
    setFront("pour");
    if (reduced) t = (meta.events_s && meta.events_s.bowl_highest) || takes.pour.end / 2;
    stage.classList.add("ready");
    requestAnimationFrame(frame);
    // the rest, one after another, once the page has settled
    let chain = new Promise(res => setTimeout(res, 900));
    addCard(takes.pour);
    TAKES.slice(1).forEach(def => {
      chain = chain.then(() => fetchTake(def, 1)).then(([m, b]) => {
        takes[def.key] = makeTake(def, m, b);
        addCard(takes[def.key]);
      }).catch(e => console.warn("hero take", def.key, e));
    });
  }).catch(() => stage.classList.add("no-gl"));
})();
