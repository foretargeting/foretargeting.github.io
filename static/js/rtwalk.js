/* The automatic tour follows the three method headings. The finger-shape
   comparison and the fingertip weights are an optional detail of the first. */
(function () {
  const fig = document.getElementById("rtWalk");
  if (!fig || !window.Clay || !window.THREE) return;
  const T = THREE, C = Clay, canvas = fig.querySelector("canvas");
  const SIGMA = 0.012;                                   // the contact fade length, metres
  const MANO_TIPS = [745, 317, 444, 556, 673];           // thumb, index, middle, ring, pinky tip vertices of MANO
  const KEYS = [                                         // one short line each, so the key never wraps over the scene
    "",
    "<i class='bn'></i>human index finger&ensp;<i class='am'></i>robot index finger",
    "<i class='am'></i>Fingertips get more weight near the surface.",
    "<i class='pr'></i>human contacts&ensp;<i class='th'></i>robot contact assignments",
    "<i class='bl'></i>servo targets&ensp;<i class='gy'></i>the fingers, stopped on the surface: they press",
    "<i class='target'></i>Target path&ensp;<i class='trials'></i>Hand trials&ensp;<i class='chosen'></i>Selected"
  ];
  const HOLD = 6, HOLD0 = 12, HOLD2 = 4.8, HOLD3 = 10.5, FADE_LOOP = 4.8;
  // ---- one renderer and scene; each clip is a group swapped in
  const r = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  r.outputEncoding = T.sRGBEncoding;
  r.shadowMap.enabled = true; r.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(24, 2, 0.01, 20);
  scene.add(new T.HemisphereLight(0xffffff, 0xc9bfb0, 0.62));
  const key = new T.DirectionalLight(0xffffff, 0.95); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.radius = 5; key.shadow.bias = -0.0004;
  Object.assign(key.shadow.camera, { left: -0.4, right: 0.4, top: 0.4, bottom: -0.4 });
  scene.add(key, key.target);
  const mat = {
    robot: new T.MeshStandardMaterial({ color: 0x434b57, roughness: 0.42, metalness: 0.2, transparent: true, opacity: 1 }),   // in the transparent pass, after the faint human hand
    object: new T.MeshStandardMaterial({ color: 0xe9c46a, roughness: 0.55, side: T.DoubleSide }),   // the thinned scan has mixed winding
    skin: new T.MeshStandardMaterial({ color: 0xd99a74, roughness: 0.62, side: T.DoubleSide, transparent: true, opacity: 0.5, depthWrite: false }),
    finger: new T.MeshStandardMaterial({ color: 0xf2a93b, roughness: 0.45, transparent: true, opacity: 1 }),
    cmd: new T.MeshStandardMaterial({ color: 0x3ea8e5, emissive: 0x3ea8e5, emissiveIntensity: 0.25, transparent: true, opacity: 0.38, depthWrite: false, depthTest: false }),   // drawn over the object: the targets lie inside it
    ahead: [0.42, 0.28, 0.16].map(o => new T.MeshStandardMaterial({ color: 0xf2a93b, emissive: 0xf2a93b, emissiveIntensity: 0.35, transparent: true, opacity: o, depthWrite: false }))
  };
  const clips = {};
  let cur = null, requestedClip = null;

  function build(name, pour, rf, op, so) {
    const meta = pour.meta, L = meta.layout, U = meta.pos_unit, NG = meta.parts.length, FPS = meta.fps, N = meta.n, sides = meta.hands || [meta.acting];
    const pp = C.arr(pour.buf, L.poses_p), pq = C.arr(pour.buf, L.poses_q), ref = C.arr(pour.buf, L.ref_object);
    const ppA = L.poses_p_alt && C.arr(pour.buf, L.poses_p_alt), pqA = L.poses_q_alt && C.arr(pour.buf, L.poses_q_alt);   // kinematic stage, bone term off
    const ppO = L.poses_p_alton && C.arr(pour.buf, L.poses_p_alton), pqO = L.poses_q_alton && C.arr(pour.buf, L.poses_q_alton);   // kinematic stage, bone term on
    const ppC = L.poses_p_cmd && C.arr(pour.buf, L.poses_p_cmd), pqC = L.poses_q_cmd && C.arr(pour.buf, L.poses_q_cmd);   // servo targets
    const root = new T.Group(); root.rotation.x = -Math.PI / 2;
    const ground = new T.Mesh(new T.PlaneGeometry(4, 4), new T.ShadowMaterial({ opacity: 0.16 })); ground.position.z = -0.001; ground.receiveShadow = true; root.add(ground);
    const geos = meta.parts.map((_, i) => C.geometry(new Float32Array(C.arr(pour.buf, L[`mesh_${i}_v`])), C.arr(pour.buf, L[`mesh_${i}_f`])));
    const add = (g, m, sh) => { const x = new T.Mesh(g, m); x.castShadow = sh !== false; root.add(x); return x; };
    const handIdx = meta.parts.map((p, i) => sides.includes(p.group) ? i : -1).filter(i => i >= 0);
    const objIdx = meta.parts.map((p, i) => p.group === "object" ? i : -1).filter(i => i >= 0);
    const wuji = handIdx.map(i => add(geos[i], mat.robot)), objs = objIdx.map(i => add(geos[i], mat.object));
    wuji.forEach(m => { m.renderOrder = 3; });
    const tipIdx = handIdx.filter(i => /_link4$/.test(meta.parts[i].name));
    const fingerOf = i => meta.parts[i].name.replace(/_link\d+$/, "");                 // e.g. left_finger2
    const cmdIdx = handIdx;                        // the whole hand at its servo targets
    // the thumb's targets curl it into the palm, behind the other targets: it is drawn last and a little stronger
    const cmdThumb = mat.cmd.clone(); cmdThumb.opacity = 0.72; cmdThumb.color.set(0x2a8fd6); cmdThumb.emissive.set(0x2a8fd6);
    const cmdHand = cmdIdx.map(i => { const th = /_finger1_/.test(meta.parts[i].name), x = add(geos[i], th ? cmdThumb : mat.cmd, false); x.visible = false; x.renderOrder = th ? 7 : 6; return x; });
    // step 1 compares the kinematic stage with the bone term off (left) and on (right), a still of meta.shape.frame
    const pair = ppA && ppO && meta.shape ? [[ppA, pqA], [ppO, pqO]].map(([P, Q]) => {
      const grp = new T.Group(); grp.rotation.x = -Math.PI / 2; grp.visible = false;
      const put = (g, m) => { const x = new T.Mesh(g, m); x.castShadow = true; grp.add(x); return x; };
      const idx = new RegExp(`^/?${meta.acting}_finger2_link\\d$`);                     // finger2 is the index finger
      const hand = handIdx.map(i => { const x = put(geos[i], idx.test(meta.parts[i].name) ? mat.finger : mat.robot); x.renderOrder = 3; return x; }), obj = objIdx.map(i => put(geos[i], mat.object));
      const gr = new T.Mesh(new T.PlaneGeometry(4, 4), new T.ShadowMaterial({ opacity: 0.16 })); gr.position.z = -0.001; gr.receiveShadow = true; grp.add(gr);
      return { grp, hand, obj, P, Q };
    }) : null;
    // the person's hands on the object, faint
    const HE = meta.hand_every, HU = meta.hand_unit;
    const tipsd = rf && C.arr(rf.buf, rf.meta.layout.human_tipsd);
    const humans = sides.map(sd => {
      const HV = L[`human_${sd}_v`], g = new T.BufferGeometry();
      g.setAttribute("position", new T.BufferAttribute(new Float32Array(HV.shape[1] * 3), 3));
      g.setIndex(new T.BufferAttribute(new Uint32Array(C.arr(pour.buf, L[`human_faces_${sd}`])), 1));
      const mesh = new T.Mesh(g, mat.skin); mesh.frustumCulled = false; mesh.renderOrder = 2; root.add(mesh);
      return { g, mesh, hv: C.arr(pour.buf, HV), NV: HV.shape[1], NH: HV.shape[0] };
    });
    const dot = (rad, color) => { const d = new T.Mesh(new T.SphereGeometry(rad, 16, 12), new T.MeshBasicMaterial({ color, transparent: true, depthTest: false })); d.renderOrder = 4; root.add(d); return d; };
    const tipDots = humans.flatMap(() => MANO_TIPS.map(() => dot(0.008, 0xf2a93b)));
    // the contacts: small spheres drawn over everything (a point cloud came out a few pixels wide), at most `max` each
    const cloud = (color, rad, max) => {
      const m = new T.InstancedMesh(new T.SphereGeometry(rad, 10, 8), new T.MeshBasicMaterial({ color, depthTest: false, transparent: true }), max);
      m.count = 0; m.renderOrder = 8; m.frustumCulled = false; m.userData.pts = new Float32Array(0); root.add(m); return m;
    };
    const cm4 = new T.Matrix4();
    function setCloud(m, a) {
      m.userData.pts = a; const n = a.length / 3, step = Math.max(1, Math.ceil(n / m.instanceMatrix.count)); let k = 0;
      for (let i = 0; i < n; i += step) { cm4.makeTranslation(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]); m.setMatrixAt(k++, cm4); }
      m.count = k; m.instanceMatrix.needsUpdate = true;
    }
    const humanC = cloud(0xf2a93b, 0.0032, 160), robotC = cloud(0x1f7fc2, 0.0028, 220);
    // the transport: thin lines from a spread of the human's contacts to the robot contact each is carried to (nearest)
    const linkMat = new T.LineBasicMaterial({ color: 0x5b6b7d, transparent: true, opacity: 0.55, depthTest: false });
    const links = new T.LineSegments(new T.BufferGeometry(), linkMat); links.renderOrder = 7; links.frustumCulled = false; root.add(links);
    function setLinks(h, r) {
      const seg = [], picked = [];
      for (let i = 0; i < h.length && picked.length < 36; i += 3) {
        const x = h[i], y = h[i + 1], z = h[i + 2];
        if (picked.some(q => (q[0] - x) ** 2 + (q[1] - y) ** 2 + (q[2] - z) ** 2 < 0.006 ** 2)) continue;
        let best = 1e9, bj = -1;
        for (let j = 0; j < r.length; j += 3) { const d = (r[j] - x) ** 2 + (r[j + 1] - y) ** 2 + (r[j + 2] - z) ** 2; if (d < best) { best = d; bj = j; } }
        if (bj < 0 || best > 0.03 ** 2) continue;
        picked.push([x, y, z]); seg.push(x, y, z, r[bj], r[bj + 1], r[bj + 2]);
      }
      links.geometry.dispose(); links.geometry = new T.BufferGeometry(); links.geometry.setAttribute("position", new T.Float32BufferAttribute(seg, 3));
    }
    const ahead = mat.ahead.map(m => { const x = add(geos[objIdx[0]], m, false); x.visible = false; x.renderOrder = 4; return x; });   // the object 0.3 / 0.7 / 1 s ahead

    const qa = new T.Quaternion(), qb = new T.Quaternion(), o3 = new T.Object3D(), v3 = new T.Vector3();
    function partAt(i, f, o, pp_ = pp, pq_ = pq) {
      const pp = pp_, pq = pq_;
      f = Math.max(0, Math.min(N - 1.001, f)); const a = Math.floor(f), s = f - a, j = (a * NG + i) * 3, k = ((a + 1) * NG + i) * 3, jq = (a * NG + i) * 4, kq = ((a + 1) * NG + i) * 4;
      o.position.set((pp[j] + (pp[k] - pp[j]) * s) * U, (pp[j + 1] + (pp[k + 1] - pp[j + 1]) * s) * U, (pp[j + 2] + (pp[k + 2] - pp[j + 2]) * s) * U);
      qa.set(pq[jq + 1], pq[jq + 2], pq[jq + 3], pq[jq]).normalize(); qb.set(pq[kq + 1], pq[kq + 2], pq[kq + 3], pq[kq]).normalize(); o.quaternion.copy(qa).slerp(qb, s);
    }
    const refAt = (f, o) => C.pose(o, ref, N, Math.max(0, Math.min(N - 1.001, f)));
    const search = so && FT.createHandSearch({
      data: so, parts: meta.parts, geos, handIdx, objIdx: objIdx[0], root, partAt, refAt, fps: FPS
    });
    function handAt(f) {
      for (const { g, hv, NV, NH } of humans) {
        const h = Math.max(0, Math.min(NH - 1.001, f / HE)), a = Math.floor(h), s = h - a, o = g.attributes.position.array, i0 = a * NV * 3, i1 = (a + 1) * NV * 3;
        for (let v = 0; v < NV * 3; v++) o[v] = (hv[i0 + v] + (hv[i1 + v] - hv[i0 + v]) * s) * HU;
        g.attributes.position.needsUpdate = true; g.computeVertexNormals();
      }
    }
    function place(f) {
      wuji.forEach((m, k) => partAt(handIdx[k], f, m)); objs.forEach((m, k) => partAt(objIdx[k], f, m)); handAt(f);
      root.updateMatrixWorld(true);
    }
    // the object's surface in the root frame, for distances: every few vertices of its mesh
    const ob = objs[0], oV = geos[objIdx[0]].attributes.position.array, STRIDE = Math.max(1, Math.round(oV.length / 3 / 2500)) * 3;
    const oW = new Float32Array(Math.ceil(oV.length / STRIDE) * 3);
    function objectWorld() {
      ob.updateMatrix(); let w = 0;
      for (let i = 0; i < oV.length; i += STRIDE) { v3.set(oV[i], oV[i + 1], oV[i + 2]).applyMatrix4(ob.matrix); oW[w++] = v3.x; oW[w++] = v3.y; oW[w++] = v3.z; }
    }
    function nearest(x, y, z) {
      let best = 1e9;
      for (let i = 0; i < oW.length; i += 3) { const dx = oW[i] - x, dy = oW[i + 1] - y, dz = oW[i + 2] - z, d = dx * dx + dy * dy + dz * dz; if (d < best) best = d; }
      return Math.sqrt(best);
    }
    const sph = new T.Sphere();
    function contactsOf(list, reach) {
      geos[objIdx[0]].computeBoundingSphere(); sph.copy(geos[objIdx[0]].boundingSphere).applyMatrix4(ob.matrix);
      const out = [];
      for (const [arr, M] of list) for (let i = 0; i < arr.length; i += 3) {
        v3.set(arr[i], arr[i + 1], arr[i + 2]); if (M) v3.applyMatrix4(M);
        if (v3.distanceTo(sph.center) > sph.radius + 0.03) continue;
        if (nearest(v3.x, v3.y, v3.z) < reach) out.push(v3.x, v3.y, v3.z);
      }
      return new Float32Array(out);
    }

    // the timeline: from before the reach to the end of the lift
    const z0 = ref[2]; let fMove = 0; while (fMove < N - 1 && ref[fMove * 7 + 2] - z0 < 0.01) fMove++;
    let fTop = fMove; for (let f = fMove; f < Math.min(N, fMove + 75); f++) if (ref[f * 7 + 2] > ref[fTop * 7 + 2]) fTop = f;   // the top of the first lift
    const f0 = Math.max(0, fMove - 40), f1 = Math.min(N - 1, fTop + 40);
    const STOPS = [f0, fMove - 26, fMove - 8, fMove + 1, fMove + 7, search ? search.start : Math.round(fMove + Math.max(14, 0.6 * (fTop - fMove)))].map(f => Math.max(f0, Math.min(f1, f)));
    // a camera on the acting hand and the object's lift, looking past the hand at the object, a little to the side
    const box = new T.Box3();
    for (let f = f0; f <= f1; f += 3) { refAt(f, o3); box.expandByPoint(o3.position); partAt(handIdx[0], f, o3); box.expandByPoint(o3.position); }
    box.expandByPoint(new T.Vector3(box.min.x, box.min.y, 0));
    refAt(fMove + 8, o3);                                         // look at the grasp, between it and the middle of the lift
    const c = box.getCenter(new T.Vector3()).lerp(o3.position, 0.3), center = new T.Vector3(c.x, c.z, -c.y), radius = box.getSize(new T.Vector3()).length() * 0.5 + 0.04;
    const oRef = new T.Object3D(); partAt(handIdx[0], fMove, o3); refAt(fMove, oRef);
    let AZ = Math.atan2(o3.position.x - oRef.position.x, -(o3.position.y - oRef.position.y)) + 0.7;
    if (sides.length > 1) {                           // two hands: look across the line between them, at both
      const other = handIdx.find(i => meta.parts[i].group !== meta.parts[handIdx[0]].group), o4 = new T.Object3D(); partAt(other, fMove, o4);
      const dx = o4.position.x - o3.position.x, dy = o4.position.y - o3.position.y;
      AZ = Math.atan2(-dy, -dx) + 0.35;
    }

    let shown = -1;
    const roi = new T.Vector3(), mean = (list) => { roi.set(0, 0, 0); list.forEach(p => roi.add(p)); return list.length ? roi.multiplyScalar(1 / list.length) : null; };
    const nearObj = (list, r = 0.1) => { const l = list.filter(p => p.distanceTo(ob.position) < r); return l.length ? l : [ob.position]; };   // the hand at the object
    const tipsNow = () => nearObj(tipIdx.map(i => wuji[handIdx.indexOf(i)].position));
    const handNow = () => nearObj(wuji.map(m => m.position), 0.14);
    function spot(step) {                              // the point the lens looks at, in the root frame (or none)
      if (step === 1) return mean(handNow());
      if (step === 2) return mean(nearObj(tipDots.map(d => d.position)));
      if (step === 3) {
        const a = humanC.userData.pts; if (!a.length) return mean(tipsNow());
        const l = []; for (let i = 0; i < a.length; i += 3) l.push(new T.Vector3(a[i], a[i + 1], a[i + 2])); return mean(l);
      }
      if (step === 4 || step === 5) return mean(tipsNow());
      return null;
    }
    function overlays(step, f, s5) {
      humans.forEach(h => { h.mesh.visible = step <= 3; });
      tipDots.forEach(d => { d.visible = step === 2; });
      humanC.visible = robotC.visible = links.visible = step === 3;
      cmdHand.forEach(x => { x.visible = false; });
      ahead.forEach((x, k) => {
        x.visible = step === 5 && !search;
        if (x.visible) refAt(f + [10, 20, 30][k], x);
      });
      if (search) search.draw(s5);
      const see = step === 4 || step === 3;   // the object see-through while the commanded hand is in it, the recorded hand, or the contacts behind it
      const op = step === 3 ? 0.3 : 0.45;
      if (mat.object.transparent !== see || (see && mat.object.opacity !== op)) { mat.object.transparent = see; mat.object.opacity = see ? op : 1; mat.object.depthWrite = !see; mat.object.needsUpdate = true; }
      // contact fade is about the person's fingertips: the robot hand goes faint and the human hand comes forward
      const ro = step === 2 ? 0.25 : 1, so = step === 2 ? 0.85 : 0.5;
      if (mat.robot.opacity !== ro) { mat.robot.opacity = ro; mat.robot.depthWrite = ro === 1; mat.robot.needsUpdate = true; }
      if (mat.skin.opacity !== so) { mat.skin.opacity = so; mat.skin.needsUpdate = true; }
      if (step === 2) {
        objectWorld();
        const D = humans.map(({ g }) => { const P = g.attributes.position.array; return MANO_TIPS.map(v => nearest(P[v * 3], P[v * 3 + 1], P[v * 3 + 2])); });
        humans.forEach(({ g }, hk) => {
          const P = g.attributes.position.array;
          MANO_TIPS.forEach((v, k) => {
            const d = tipDots[hk * MANO_TIPS.length + k], x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2], dist = D[hk][k], phi = Math.exp(-Math.max(0, dist - 0.002) / SIGMA);
            d.position.set(x, y, z); d.scale.setScalar(0.25 + 1.15 * phi); d.material.opacity = 0.07 + 0.93 * phi;   // far: a faint speck; on the object: full
          });
        });
      }
      if (step === 3 && step !== shown) {
        objectWorld();
        setCloud(humanC, contactsOf(humans.map(h => [h.g.attributes.position.array, null]), 0.008));
        setCloud(robotC, contactsOf(wuji.map((m, k) => { m.updateMatrix(); return [geos[handIdx[k]].attributes.position.array, m.matrix]; }), 0.006));
        setLinks(humanC.userData.pts, robotC.userData.pts);
      }
      if (step === 4 && ppC) {
        objectWorld();
        cmdIdx.forEach((i, k) => { cmdHand[k].visible = true; partAt(i, f, cmdHand[k], ppC, pqC); });
      }
      shown = step;
      return spot(step);
    }
    const LMA = L[`human_${meta.acting}_lm`] && C.arr(pour.buf, L[`human_${meta.acting}_lm`]);
    const lmF = (f, j, v) => { const b = Math.max(0, Math.min(LMA.length / 63 - 1, Math.round(f / HE))) * 63 + j * 3; return v.set(LMA[b] * HU, LMA[b + 1] * HU, LMA[b + 2] * HU); };
    const pw = new T.Vector3(), pi = new T.Vector3(), pk = new T.Vector3(), pn = new T.Vector3(), pa = new T.Vector3();
    // the contact seen side-on: perpendicular to the line from the object's centre out to the spot, a little from above, so
    // neither the hand nor the object hides it
    function sideView(spotL, v, prefer) {
      const rr = v3.copy(spotL).sub(ob.position); rr.z = 0; if (rr.lengthSq() < 1e-8) rr.set(1, 0, 0); rr.normalize();
      const sd = new T.Vector3(-rr.y, rr.x, 0), up = new T.Vector3(0, 0, 0.5), m = new T.Matrix3().setFromMatrix4(root.matrixWorld);
      const s1 = sd.clone().add(up).addScaledVector(rr, 0.35).normalize().applyMatrix3(m).normalize();
      const s2 = sd.clone().negate().add(up).addScaledVector(rr, 0.35).normalize().applyMatrix3(m).normalize();
      return v.copy(s1.dot(prefer) >= s2.dot(prefer) ? s1 : s2);
    }
    // contact fade: the last 0.8 s of the reach, replayed; seen across the fingertips' path so the gap to the surface shows
    let fadeWin = [Math.max(f0, fMove - 26), Math.min(f1, fMove + 2)];
    // with the recorded tips' distances (the refine export): the 1.5 s before the fingertips first reach the object
    // (from far, up to 12 cm, to on it), ending at the touch, before any lift
    if (tipsd) {
      const K = tipsd.length / 5, W = 22, m = k => { let a = 0; for (let j = 0; j < 5; j++) a += Math.min(120, Math.max(0, tipsd[k * 5 + j] * 0.1)); return a / 5; };
      let far = false, bk = -1;
      for (let k = 0; k < K; k++) { const d = m(k); if (d > 30) far = true; else if (far && d < 8) { bk = k; break; } }
      if (bk > 0) fadeWin = [Math.max(0, (bk - W) * HE), Math.min(N - 1, bk * HE + 2)];
    }
    const tA = new T.Vector3(), tB = new T.Vector3(), tmp = new T.Object3D();
    // the hand that reaches: the one whose fingertips are nearest the object when the reach ends
    const oEnd = new T.Object3D(); partAt(objIdx[0], fadeWin[1], oEnd);
    const reachSide = sides.map(sd => { let d = 0; const l = tipIdx.filter(i => meta.parts[i].group === sd); l.forEach(i => { partAt(i, fadeWin[1], tmp); d += tmp.position.distanceTo(oEnd.position); }); return [sd, d / l.length]; })
      .sort((x, y) => x[1] - y[1])[0][0];
    const actTips = tipIdx.filter(i => meta.parts[i].group === reachSide);
    const tipMean = (f, v) => { v.set(0, 0, 0); actTips.forEach(i => { partAt(i, f, tmp); v.add(tmp.position); }); return v.multiplyScalar(1 / actTips.length); };
    function approachView(v, prefer) {
      tipMean(fadeWin[0], tA); tipMean(fadeWin[1], tB);
      const d = tB.clone().sub(tA).normalize(), up = new T.Vector3(0, 0, 1);
      let sd = d.clone().cross(up); if (sd.lengthSq() < 1e-4) sd.set(1, 0, 0); sd.normalize();
      const m = new T.Matrix3().setFromMatrix4(root.matrixWorld);
      const s1 = sd.clone().addScaledVector(up, 0.25).normalize().applyMatrix3(m).normalize(), s2 = sd.clone().negate().addScaledVector(up, 0.25).normalize().applyMatrix3(m).normalize();
      return v.copy(s1.dot(prefer) >= s2.dot(prefer) ? s1 : s2);
    }
    // the grip stop: across the thumb's move from where it stops to its target, a little from above, so the curl shows
    const thIdx = cmdIdx.map((i, k) => /_finger1_link4$/.test(meta.parts[i].name) && meta.parts[i].group === meta.acting ? k : -1).filter(k => k >= 0);
    const gA = new T.Vector3(), gB = new T.Vector3(), gO = new T.Object3D();
    function gripView(f, v, prefer) {
      if (!ppC || !thIdx.length) return null;
      gA.set(0, 0, 0); gB.set(0, 0, 0);
      thIdx.forEach(k => { partAt(cmdIdx[k], f, gO); gA.add(gO.position); partAt(cmdIdx[k], f, gO, ppC, pqC); gB.add(gO.position); });
      const d = gB.sub(gA); if (d.lengthSq() < 1e-8) return null; d.normalize();
      const up = new T.Vector3(0, 0, 1), s1 = new T.Vector3().crossVectors(d, up); if (s1.lengthSq() < 1e-6) s1.set(1, 0, 0);
      s1.normalize().addScaledVector(up, 0.45).normalize();
      const s2 = s1.clone().set(-s1.x, -s1.y, s1.z), m = new T.Matrix3().setFromMatrix4(root.matrixWorld);
      s1.applyMatrix3(m).normalize(); s2.applyMatrix3(m).normalize();
      return v.copy(s1.dot(prefer) >= s2.dot(prefer) ? s1 : s2);
    }
    function palmView(f, v, prefer) {               // from the palm's side and across the knuckles, a little above: where the contacts are
      if (!LMA) return null;
      lmF(f, 0, pw); lmF(f, 5, pi); lmF(f, 17, pk);
      pa.copy(pk).sub(pi).normalize();                                        // across the knuckles
      pn.copy(pi).sub(pw).cross(pk.clone().sub(pw)).normalize();             // the palm's normal, turned toward the object
      if (pn.dot(v3.copy(ob.position).sub(pw)) < 0) pn.negate();
      // mostly along the palm's normal (through the object, onto the palm and the finger pads), a little across the
      // knuckles and from above; never from under the desk
      const sv = sg => { const x = pn.clone().addScaledVector(pa, 0.35 * sg); x.z += 0.2; if (x.z < -0.05) x.z = -0.05; return x.normalize(); };
      const s1 = sv(1), s2 = sv(-1);
      const m = new T.Matrix3().setFromMatrix4(root.matrixWorld);
      s1.applyMatrix3(m).normalize(); s2.applyMatrix3(m).normalize();
      return v.copy(s1.dot(prefer) >= s2.dot(prefer) ? s1 : s2);
    }
    // the pair at the shape frame, with the person's hands there too; side 0 = bone term off, 1 = on
    const humanGhosts = pair ? pair.map(pp2 => humans.map(h => { const m2 = new T.Mesh(h.g, mat.skin); m2.frustumCulled = false; m2.renderOrder = 2; pp2.grp.add(m2); return m2; })) : null;
    // the person's bones at the shape frame, from the recording's 21 landmarks: the line each robot finger should lie along
    const LM = pair && L[`human_${meta.acting}_lm`] ? C.arr(pour.buf, L[`human_${meta.acting}_lm`]) : null;
    const lmAt = (j) => { const b = Math.round(meta.shape.frame / HE) * 63 + j * 3; return new T.Vector3(LM[b] * HU, LM[b + 1] * HU, LM[b + 2] * HU); };
    // the person's index finger as bones, inside their own hand mesh: joint centres are the means of MANO vertex rings
    // (wrist, index MCP / PIP / DIP, middle MCP; picked from the MANO joint regressor's heaviest vertices, within ~4 mm
    // of it), the bone ends a little inside the fingertip vertex. Each bone is shaped like the real one: a broad base,
    // a shaft flattened palm to back and bowed toward the back, and a head with two condyles (a rounded head on the
    // metacarpal, a flat tuft on the distal phalanx). Ivory with a thin rim, drawn over everything.
    const RING = [[33,34,37,38,39,44,45,50,51,52,53,84,85,91,106,107,110,111,116,119,190,191,192,193,205,209,210,211,232,235],
      [11,13,15,62,63,64,65,93,127,128,129,132,137,138,144,149,150,168,169,170,171,172,173,176,186,258,259,260,263,274],
      [46,47,48,49,56,57,58,59,86,87,133,134,155,156,164,165,166,167,174,175,176,189,195,212,213,223,225,226,280,283],
      [224,294,295,296,297,298,299,300,301,316,330,341],
      [74,75,76,137,143,151,185,186,187,220,228,246,247,262,263,269,270,276,277,288,368,369,370,371,378,379,380,383,386,399]];
    const actH = humans[sides.indexOf(meta.acting)];
    if (pair && actH) {
      const hf = Math.min(actH.NH - 1, Math.round(meta.shape.frame / HE)) * actH.NV * 3;
      const vtx = i => new T.Vector3(actH.hv[hf + i * 3] * HU, actH.hv[hf + i * 3 + 1] * HU, actH.hv[hf + i * 3 + 2] * HU);
      const ring = ids => ids.reduce((v, i) => v.add(vtx(i)), new T.Vector3()).multiplyScalar(1 / ids.length);
      const [J0, J1, J2, J3, J4] = RING.map(ring), tip = vtx(317);
      const ivory = new T.MeshStandardMaterial({ color: 0xf1e7cf, roughness: 0.72, emissive: 0x2c2216, emissiveIntensity: 0.22, transparent: true, opacity: 1, depthTest: false });
      const rim = new T.MeshBasicMaterial({ color: 0x8a6846, side: T.BackSide, transparent: true, opacity: 0.85, depthTest: false });
      // kind: 0 metacarpal, 1 phalanx (proximal / middle), 2 distal phalanx; local frame x across, y along, z toward the back
      function boneGeo(len, r, kind) {
        const NR = 40, NA = 28, pos = [], idx = [];
        for (let i = 0; i <= NR; i++) {
          const u = i / NR, t = 0.5 - 0.5 * Math.cos(Math.PI * u);                    // denser at the ends
          const base = Math.exp(-Math.pow(t / 0.15, 2)), head = Math.exp(-Math.pow((1 - t) / 0.14, 2));
          const w = kind === 2 ? 0.62 + 0.8 * base + 0.7 * head                         // thin shaft, broad base, spade tuft
                  : 1 + (kind === 0 ? 0.35 : 0.5) * base + (kind === 0 ? 0.55 : 0.3) * head;
          const flat = kind === 2 ? 0.55 + 0.25 * base : 0.78 + 0.12 * head;             // palm-to-back over side-to-side
          const end = Math.pow(Math.max(0, 1 - Math.pow(2 * t - 1, 2 * (kind === 0 ? 5 : 6))), 0.5);
          const bow = (kind === 2 ? 0.01 : 0.045) * len * Math.sin(Math.PI * t);         // bowed toward the back
          for (let k = 0; k < NA; k++) {
            const th = (k / NA) * Math.PI * 2, cx = Math.cos(th), sz = Math.sin(th);
            const x = r * w * end * cx, z = r * w * flat * end * sz + bow;
            // the head's two condyles: pull the middle of the end in, on the palm side most
            const groove = kind === 1 ? 0.22 * r * head * Math.exp(-Math.pow(cx / 0.42, 2)) * (sz < 0 ? 1 : 0.35) : 0;
            pos.push(x, (t - 0.5) * len - groove * (t > 0.5 ? 1 : 0), z);
          }
        }
        for (let i = 0; i < NR; i++) for (let k = 0; k < NA; k++) {
          const a0 = i * NA + k, a1 = i * NA + (k + 1) % NA, b0 = a0 + NA, b1 = a1 + NA;
          idx.push(a0, b0, a1, a1, b0, b1);
        }
        const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
        return g;
      }
      const curl = J3.clone().sub(J2).sub(J2.clone().sub(J1));                         // the finger bends toward the palm
      const across = J4.clone().sub(J1).normalize();
      const GAP = 0.0012;
      const segs = [[J1, J2, 0.0039, 1], [J2, J3, 0.0032, 1], [J3, J3.clone().lerp(tip, 0.84), 0.0026, 2]];
      // the bones hang from the index knuckle of the robot in the "ours" panel, the same place in both panels
      const knuckle = handIdx.findIndex(i => new RegExp(`^/?${meta.acting}_finger2_link1$`).test(meta.parts[i].name));
      pair.forEach(p2 => { p2.bones = new T.Group(); p2.grp.add(p2.bones); p2.boneAt = J1.clone(); p2.boneFwd = tip.clone().sub(J1).normalize(); p2.knuckle = knuckle; });
      pair.forEach(p2 => segs.forEach(([a0, a1, rad, kind]) => {
        const d = a1.clone().sub(a0), L0 = d.length(); d.normalize();
        const x = across.clone().addScaledVector(d, -across.dot(d)).normalize();
        let z = new T.Vector3().crossVectors(x, d);                                       // y = d, x across, z = x cross y
        if (curl.lengthSq() > 1e-8 && z.dot(curl) > 0) { x.negate(); z.negate(); }        // z toward the back of the hand
        const M = new T.Matrix4().makeBasis(x, d, z);
        const len = Math.max(0.004, L0 - 2 * GAP), g = boneGeo(len, rad, kind), c = a0.clone().addScaledVector(d, L0 / 2);
        const o = new T.Mesh(g, rim); o.quaternion.setFromRotationMatrix(M); o.position.copy(c); o.scale.set(1.16, 1 + 0.0014 / len, 1.16); o.renderOrder = 7; p2.bones.add(o);
        const m = new T.Mesh(g, ivory); m.quaternion.setFromRotationMatrix(M); m.position.copy(c); m.renderOrder = 8; p2.bones.add(m);
      }));
    }
    function showPair(k) {
      const fS = meta.shape.frame, p2 = pair[k];
      pair.forEach((q, j) => { q.grp.visible = j === k; }); root.visible = false;
      p2.hand.forEach((m, j) => partAt(handIdx[j], fS, m, p2.P, p2.Q)); p2.obj.forEach((m, j) => partAt(objIdx[j], fS, m, p2.P, p2.Q));
      handAt(fS);
      if (p2.bones && p2.knuckle >= 0) {          // the person is the same in both panels: both take the knuckle of "ours" (bone term on)
        const kn = new T.Object3D(); partAt(handIdx[p2.knuckle], fS, kn, pair[1].P, pair[1].Q);
        p2.bones.position.copy(kn.position).sub(p2.boneAt).multiplyScalar(1 - 0.4)    // 40 % of the way back into the person's hand,
          .addScaledVector(p2.boneFwd, 0.014);                                       // and 14 mm toward the fingertip, onto the yellow finger
      }
      p2.grp.updateMatrixWorld(true);
    }
    function pairView(v) {                          // look along the knuckles (index to pinky): the fingers in profile, their bend visible
      v.copy(lmAt(17)).sub(lmAt(5)).normalize(); v.z = Math.max(v.z, 0) + 0.35;   // and a little from above
      return v.transformDirection(pair[1].grp.matrixWorld);
    }
    function endPair() { pair.forEach(q => { q.grp.visible = false; }); root.visible = true; }
    const subjects = [...objs, ...wuji, ...humans.map(h => h.mesh)];
    if (!search) subjects.push(...ahead);
    const paired = pair && pair.flatMap((p,i) => [...p.hand, ...p.obj, ...humanGhosts[i]]);
    return { name, root, subjects, paired, refinement: [pour, rf, op],
      search,
      palmView, gripView, sideView, fadeWin, approachView,
      pair: pair && { groups: pair.map(q => q.grp), show: showPair, view: pairView, end: endPair },
      STOPS, place, overlays, center, AZ, reset: () => { shown = -1; } };
  }

  // ---- the view: it follows the object half way and, at a stop, leans in on the spot that step is about
  const lookT = new T.Vector3(), viewDir = new T.Vector3(0, 0.5, 1).normalize();
  const camDir = new T.Vector3(), fitGrasp = FT.graspCamera(camera);
  const searchViews = { mustard: [2.92, .90], rubic: [-2.80, .58], drill: [-2.62, .52] };
  let cut = true;

  // ---- playback: play at a reading pace, hold at each stop, loop
  const keyEl0 = document.getElementById("rwKey");
  if (keyEl0 && window.ResizeObserver) new ResizeObserver(() => fig.style.setProperty("--keyh", keyEl0.offsetHeight + "px")).observe(keyEl0);   // the split's caption sits above the key, however many lines it takes
  const keyEl = keyEl0, prog = document.getElementById("rwProg"), playBtn = document.getElementById("rwPlay"), hud = fig.querySelector(".rw-hud");
  const btns = [...fig.querySelectorAll(".rw-steps [data-s]")], clipBtns = [...fig.querySelectorAll(".rw-clips button")];
  let t = 0, step = -1, hold = 0, paused = false, visible = false, last = null, el5 = 0, sway = 0;   // sway: the camera's slow drift, stopped while paused
  const fingers = document.getElementById("rwFingers"), rfFig = document.getElementById("rfFig");
  let selected = null, inspecting = false;
  const refinement = FT.createRefinement(rfFig, canvas, r, scrub => {
    selected = 0;
    inspecting = true;
    if (scrub) setPaused(true);
  });
  const chapter = i => i < 3 ? 0 : i;
  const nextStep = i => {
    if (i === 1 || i === 2) return i === 1 ? 2 : 1;
    if (selected !== null) return selected;
    return i === 0 ? 3 : i === 3 ? 5 : 0;
  };
  const holdFor = i => i === 0 ? HOLD0 : i === 2 ? HOLD2 : i === 3 ? HOLD3 : i === 5 && cur && cur.search ? cur.search.hold : HOLD;
  // drag to turn: an offset on the stop's own view, kept while the stop lasts, eased away when the next one begins
  let drag = null, dAz = 0, dEl = 0, relax = false;
  canvas.style.cursor = "grab";
  canvas.addEventListener("pointerdown", e => { drag = { x: e.clientX, y: e.clientY, az: dAz, el: dEl }; relax = false; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = "grabbing"; });
  canvas.addEventListener("pointermove", e => { if (!drag) return; dAz = drag.az - (e.clientX - drag.x) * 0.008; dEl = Math.max(-1.2, Math.min(1.2, drag.el + (e.clientY - drag.y) * 0.006)); });
  const endDrag = () => { drag = null; canvas.style.cursor = "grab"; };
  canvas.addEventListener("pointerup", endDrag); canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("dblclick", () => { relax = true; });
  function setStep(k) {
    relax = true; el5 = 0;
    if (step !== k) { cut = true; dAz = dEl = 0; }
    step = k;
    inspecting = false;
    fingers.setAttribute("aria-pressed", k === 1 || k === 2);
    rfFig.hidden = k !== 0;
    fig.classList.toggle("refining", k === 0);
    fig.classList.toggle("searching", k === 5);
    fig.classList.remove("split");
    if (k === 0) {
      printAt(false);
      hud.classList.remove("show");
      hud.dataset.t = "";
      refinement.start(cur.name, cur.refinement);
    } else {
      canvas.setAttribute("aria-label", k === 5 ? "The object’s target path stays fixed. Blue hands illustrate commands tested in MuJoCo. Orange shows the selected motion." :
        k === 3 ? "Matching human contacts to the robot hand." : "Fingertip positions and finger alignment.");
    }
    btns.forEach(b => {
      const on = +b.dataset.s === chapter(k);
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on);
    });
    // each swatch stays with its words when the key wraps
    const keyText = k === 5 && !cur.search ? "<i class='am'></i>Target poses" : KEYS[k];
    keyEl.innerHTML = k >= 0 ? keyText.split("&ensp;").map(x => `<span class="ki">${x}</span>`).join("") : "";
    keyEl.classList.toggle("show", k >= 0);
  }
  function jump(i) {
    if (!cur) return;
    t = cur.STOPS[i];
    setStep(i);
    hold = holdFor(i);
    if (i === 3 && paused) hold -= 5.8;
    if (i === 5 && paused && cur.search) {
      el5 = cur.search.preview;
      hold -= el5;
    }
    cur.reset();
  }
  function use(clip) {
    if (cur) { scene.remove(cur.root); if (cur.pair) cur.pair.groups.forEach(g => scene.remove(g)); }
    if (drawn && drawn !== cur) scene.remove(drawn.root);
    cur = clip; drawn = clip; scene.add(clip.root); if (clip.pair) clip.pair.groups.forEach(g => scene.add(g)); clip.reset();

    key.target.position.copy(clip.center); key.position.copy(clip.center).add(new T.Vector3(-0.35, 2.0, 0.55));
    cut = true; dAz = dEl = 0;
    jump(selected ?? chapter(step));
    fig.classList.add("ready");
  }
  const FADE_ALT = { mustard: "mustard4" };
  let drawn = null;                                 // the clip whose scene is in the stage (cur, or its fadeAlt at the contact fade stop)
  function pick(name) {
    requestedClip = name;
    fig.classList.remove("ready");
    fig.querySelector(".rt-loading").textContent = "Loading the recording…";
    clipBtns.forEach(b => { const on = b.dataset.clip === name; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    if (clips[name]) { use(clips[name]); return; }
    // Mustard's own take starts with the hand already on the bottle, so its contact fade stop plays the reach of another
    // take of the same bottle (FADE_ALT); every other stop stays on the clip itself
    const alt = FADE_ALT[name];
    Promise.all([C.load(`real_${name}`), C.load(`refine_${name}`), name === "mustard" ? C.load("refhand_mustard").catch(() => null) : null, C.load(`searchhand_${name}`).catch(() => null),
      alt ? Promise.all([C.load(`real_${alt}`), C.load(`refine_${alt}`).catch(() => null)]).catch(() => null) : null])
      .then(([d, rf, op, so, ad]) => {
        if (!clips[name]) { clips[name] = build(name, d, rf, op, so); if (ad) clips[name].fadeAlt = build(alt, ad[0], ad[1], null); }
        if (requestedClip === name) use(clips[name]);
      }).catch(e => {
        if (requestedClip === name) fig.querySelector(".rt-loading").textContent = "Couldn’t load this recording. Select another to retry.";
        console.error(e);
      });
  }
  btns.forEach(b => b.addEventListener("click", () => {
    const chosen = +b.dataset.s;
    selected = selected === chosen ? null : chosen;
    dAz = dEl = sway = 0; cut = true;
    if (printer) printer.resetView();
    jump(chosen);
  }));
  fingers.addEventListener("click", () => {
    selected = step === 1 || step === 2 ? 0 : 1;
    dAz = dEl = 0;
    jump(selected);
  });
  clipBtns.forEach(b => b.addEventListener("click", () => pick(b.dataset.clip)));
  function setPaused(p) { paused = p; playBtn.classList.toggle("paused", p); playBtn.setAttribute("aria-label", p ? "Play" : "Pause"); }
  playBtn.addEventListener("click", () => setPaused(!paused));
  setPaused(!!FT.reduced);
  new IntersectionObserver(es => { visible = es[es.length - 1].isIntersecting; last = null; }, { rootMargin: "60px" }).observe(fig);
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); pick(clipBtns[0].dataset.clip); } }, { rootMargin: "300px" });
  io.observe(fig);

  // the contact transport stop: the contact print on its own canvas over the stage, loaded for the clip on first use
  const printCanvas = fig.querySelector(".rw-print"), stageEl = fig.querySelector(".rw-stage");
  let printer = null, printFor = null, printShown = false;
  function printAt(on) {
    if (on && !printer && window.FTPrint && printCanvas) {
      printer = window.FTPrint(printCanvas, null);
    }
    if (on && printer && printFor !== cur.name) {
      printFor = cur.name;
      const name = cur.name;
      printer.load(`otwalk_${name}`, `walk_${name}`, () => { printer.clip = name; });
    }
    const show = on && printer && printer.ready() && printer.clip === cur.name;
    if (!!show === printShown) return;
    printShown = !!show; stageEl.classList.toggle("print", printShown);
  }
  function frame(now) {
    requestAnimationFrame(frame);
    if (!visible || document.hidden || !cur || fig.inert || cur.name !== requestedClip) { last = null; return; }
    const s = now / 1000, dt = last == null ? 0 : Math.min(0.05, s - last); last = s;
    if (relax && !drag) { dAz *= 0.9; dEl *= 0.9; if (Math.abs(dAz) + Math.abs(dEl) < 1e-3) { dAz = dEl = 0; relax = false; } }
    if (!paused && !drag) sway += dt;
    if (!paused && !drag && !inspecting) {
      hold = Math.max(0, hold - dt);
      if (step === 5 && cur.search) el5 = cur.search.hold - hold;
      if (!hold) jump(nextStep(step));
    }
    prog.style.transform = `scaleX(${inspecting ? 0 : 1 - hold / holdFor(step)})`;
    if (step === 0) {
      refinement.frame(paused || drag ? 0 : dt, dAz, dEl, inspecting ? null : HOLD0 - hold);
      return;
    }
    let tShow = t;
    const vc = step === 2 && (hold > 0 || paused) && cur.fadeAlt ? cur.fadeAlt : cur;
    if (drawn !== vc) { scene.remove(drawn.root); scene.add(vc.root); drawn = vc; vc.reset(); }
    if (step === 2 && (hold > 0 || paused)) {        // the approach, slowly, again and again: the targets grow as the fingertips near
      const [a, b] = vc.fadeWin, ph = ((HOLD2 - Math.max(0, hold)) / FADE_LOOP) % 1;   // frozen while paused   // from the reach's start when the stop begins
      tShow = a + (b - a) * Math.min(1, ph / 0.8);
    }
    const s5 = step === 5 && cur.search && vc === cur && (hold > 0 || paused) ? cur.search.phase(el5) : null;
    if (s5) tShow = s5.t;
    const label = s5 ? s5.label : "";
    if (hud.dataset.t !== label) {
      hud.dataset.t = label;
      hud.textContent = label;
      hud.classList.toggle("show", !!label);
      hud.classList.toggle("executing", !!s5 && (s5.select > 0 || !!s5.replay));
    }
    // Drive the contact canvas on the tour's clock. Once it covers the
    // walkthrough, skip the second hand rig, camera fit and shadow pass.
    printAt(step === 3);
    if (printShown) {
      printer.draw(HOLD3 - hold);
      printer.st.render(sway);
      return;
    }
    vc.place(tShow);
    const spot = vc.overlays(step, Math.round(tShow), s5);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    FT.sizeGrasp(r, w, h);
    // step 1 splits the stage: the fingertips-only stage on the left, ours on the right, one camera
    const split = step === 1 && !!vc.pair, vw = split ? w / 2 : w;
    fig.classList.toggle("split", split);
    camera.aspect = vw / h; camera.updateProjectionMatrix();
    const holding = (hold > 0 || paused) && step >= 0 && (spot || split);

    const A = vc.AZ + (FT.reduced ? 0 : 0.07 * Math.sin(sway * 0.2)), E = 0.42;
    if (s5) {
      const [az, el] = searchViews[vc.name];
      viewDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    } else if (split) {                             // the fingers in profile; the view eases there and back
      vc.pair.show(0); vc.pair.show(1);
      vc.pair.view(lookT); viewDir.lerp(lookT, cut ? 1 : 0.08).normalize();
    } else {
      lookT.set(Math.cos(E) * Math.sin(A), Math.sin(E), Math.cos(E) * Math.cos(A));
      if (holding && step === 2) vc.approachView(lookT, lookT.clone());
      else if (holding && step === 3 && vc.palmView(tShow, lookT, lookT.clone())) { /* from the palm's side, through the object: the contacts face the camera */ }
      else if (holding && step === 4 && vc.gripView(tShow, lookT, lookT.clone())) { /* across the thumb's curl */ }
      else if (holding && step >= 3 && step <= 4 && spot) vc.sideView(spot, lookT, lookT.clone());
      viewDir.lerp(lookT, cut ? 1 : 0.08).normalize();
    }
    camDir.copy(viewDir);
    if (dAz || dEl) {
      const az = Math.atan2(camDir.x, camDir.z) + dAz, el = Math.max(0.04, Math.min(1.45, Math.asin(Math.max(-1, Math.min(1, camDir.y))) + dEl));
      camDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    }
    // The trial wrists can rise above the executed hand. Leave them clear of the controls.
    const head = split ? (w < 450 ? 72 : 88) : s5 ? Math.max(55, hud.offsetTop + hud.offsetHeight + 9) + .045 * h : 54;
    const foot = Math.max(46, keyEl.offsetHeight + 24);
    if (!split) vc.root.updateMatrixWorld(true);
    const subjects = s5 ? vc.search.subjects : split ? vc.paired : vc.subjects;
    fitGrasp(camDir, subjects, Math.min(.30, head/h), Math.min(.25, foot/h), cut);
    cut = false;
    r.setScissorTest(split);
    if (split) {
      vc.pair.show(0); r.setViewport(0, 0, vw, h); r.setScissor(0, 0, vw, h); r.render(scene, camera);
      vc.pair.show(1); r.setViewport(vw, 0, vw, h); r.setScissor(vw, 0, vw, h); r.render(scene, camera);
      vc.pair.end();
    } else {
      r.setViewport(0, 0, w, h); r.render(scene, camera);
    }
  }
  requestAnimationFrame(frame);
})();
