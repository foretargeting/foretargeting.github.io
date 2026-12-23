/* Replay two planning windows in detail, then the recorded execution.
   The reference is an input. Only hand commands are optimized. */
FT.createHandSearch = function ({ data, parts, geos, handIdx, objIdx, root, partAt, refAt, fps }) {
  const T = THREE, V = T.Vector3;
  const { frames, times, layout, tips, unit, commit_s } = data.meta;
  const [, rounds, count, steps, fingers] = layout.tips.shape;
  const read = key => Clay.arr(data.buf, layout[key]);
  const trial = read("tips"), kept = read("kept");
  const names = parts.map(p => p.name.replace(/^\//, ""));
  const tipIds = tips.map(name => names.indexOf(name));
  const end = frames[frames.length - 1] + commit_s * fps;
  const horizon = times[steps - 1];
  const smooth = (x, lo, hi) => T.MathUtils.smoothstep(x, lo, hi);
  const group = new T.Group();
  root.add(group);
  group.visible = false;
  const probe = new T.Object3D();
  const atPart = (id, f) => { partAt(id, f, probe); return probe.position.clone(); };
  const atRef = f => { refAt(f, probe); return probe.position.clone(); };
  const mesh = (geo, mat, order) => {
    const m = new T.Mesh(geo, mat);
    m.renderOrder = order;
    group.add(m);
    return m;
  };
  const violet = 0x8160d6, amber = 0xef8822;
  const ink = (color, opacity = 1) => new T.MeshBasicMaterial({
    color: new T.Color(color).convertSRGBToLinear(), opacity, transparent: true, depthWrite: false, depthTest: false
  });
  // A light centre and a stronger rim keep the grasp readable through other trials.
  function glass(color) {
    return new T.ShaderMaterial({
      uniforms: { tint: { value: new T.Color(color) }, alpha: { value: 1 } },
      transparent: true, depthWrite: false,
      vertexShader: `
        varying vec3 n;
        void main() {
          n = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        varying vec3 n;
        uniform vec3 tint;
        uniform float alpha;
        void main() {
          vec3 N = normalize(n);
          float rim = pow(1. - abs(N.z), 2.);
          float light = max(dot(N, normalize(vec3(-.6, .8, .45))), 0.);
          gl_FragColor = vec4(mix(tint, vec3(1.), .28 * light), alpha * (.29 + .71 * rim));
        }`
    });
  }
  const target = mesh(geos[objIdx], glass(violet), 4);
  const mark = (radius, color, order) => mesh(new T.SphereGeometry(radius, 16, 10), ink(color), order);
  const cursor = mark(.0043, violet, 12);
  const tube = (points, radius) => new T.TubeGeometry(new T.CatmullRomCurve3(points), 64, radius, 6, false);
  // One unchanging path for the whole clip, even as the planning window advances.
  const refPoints = Array.from({ length: 61 }, (_, i) => atRef(frames[0] + (end - frames[0]) * i / 60));
  const guide = mesh(tube(refPoints, .00165), ink(violet, .93), 7);
  const dash = guide.geometry.index.array, segments = [];
  for (let i = 0; i < 64; i++) {
    if (i % 4 < 3) segments.push(...dash.slice(i * 36, (i + 1) * 36));
  }
  guide.geometry.setIndex(segments);

  // Three representative rollouts: the top-ranked trial, then two that show
  // different finger movements. Selection never depends on the object's path.
  function windowData(w) {
    const anchors = tipIds.map(id => atPart(id, frames[w]));
    const offset = (src, index, f) => new V().fromArray(src, index * 3).multiplyScalar(unit).add(anchors[f]);
    function sequence(r, k) {
      const base = ((w * rounds + r) * count + k) * steps;
      return Array.from({ length: steps }, (_, j) => anchors.map((_, f) => {
        if (k < 0) return offset(kept, (w * steps + j) * (fingers + 1) + f, f);
        return offset(trial, (base + j) * fingers + f, f);
      }));
    }
    function distance(a, b) {
      let d = 0;
      for (let j = 1; j < steps; j++) {
        for (let i = 0; i < fingers; i++) d += a[j][i].distanceToSquared(b[j][i]);
      }
      return d;
    }
    const candidates = Array.from({ length: rounds }, (_, r) => {
      const paths = Array.from({ length: count }, (_, i) => sequence(r, i));
      const examples = [paths[0]];
      while (examples.length < 3) {
        const spread = paths.map(p => Math.min(...examples.map(q => distance(p, q))));
        examples.push(paths[spread.indexOf(Math.max(...spread))]);
      }
      return examples;
    });
    const selected = sequence(0, -1);
    candidates.push([selected, selected, selected]);
    return candidates;
  }

  // Only fingertip positions were exported for each trial. Reconstruct a
  // silhouette from the recorded links at that time, keeping link lengths.
  // The solid robot always uses the original, unmodified playback poses.
  const unique = handIdx.filter((i, j) => !j || names[i] !== names[handIdx[j - 1]] ||
    geos[i].attributes.position.count !== geos[handIdx[j - 1]].attributes.position.count);
  // Frame the lift using points on the meshes. The empty corners of a
  // bounding box used to push the lens back, especially on the drill.
  const subjects = [];
  for (let j = 0; j <= 12; ++j) {
    const f = T.MathUtils.lerp(frames[0], end, j / 12);
    const samples = [];
    for (const id of [...unique, objIdx]) {
      partAt(id, f, probe);
      const pos = geos[id].attributes.position;
      const stride = Math.max(1, Math.floor(pos.count / (id === objIdx ? 180 : 12)));
      for (let k = 0; k < pos.count; k += stride) {
        const p = new V().fromBufferAttribute(pos, k);
        samples.push(p.applyQuaternion(probe.quaternion).add(probe.position));
      }
    }
    subjects.push({ visible: true, geometry: new T.BufferGeometry().setFromPoints(samples), matrixWorld: root.matrixWorld });
  }
  const hands = [...new Set(handIdx.map(i => parts[i].group))].map(side => {
    const links = unique.filter(i => parts[i].group === side);
    const digits = tips.flatMap((name, index) => {
      if (parts[tipIds[index]].group !== side) return [];
      const chain = links.filter(i => names[i].startsWith(name.replace(/4$/, "")));
      return [{ index, chain, tip: tipIds[index] }];
    });
    return { links, digits };
  });
  const adjust = new V(), from = new V(), to = new V(), rotation = new T.Quaternion();
  function fitHand(links, points, f) {
    for (const i of unique) partAt(i, f, links[i]);
    for (const hand of hands) {
      adjust.set(0, 0, 0);
      for (const { index, tip } of hand.digits) adjust.add(points[index]).sub(links[tip].position);
      adjust.divideScalar(hand.digits.length);
      for (const i of hand.links) links[i].position.add(adjust);
      for (const { index, chain, tip } of hand.digits) {
        // Rotate the attached segments about each joint, distal to proximal.
        for (let j = chain.indexOf(tip) - 1; j >= 0; --j) {
          const pivot = links[chain[j]].position;
          from.subVectors(links[tip].position, pivot).normalize();
          to.subVectors(points[index], pivot).normalize();
          rotation.setFromUnitVectors(from, to);
          for (let k = j; k < chain.length; ++k) {
            const link = links[chain[k]];
            if (k !== j) link.position.sub(pivot).applyQuaternion(rotation).add(pivot);
            link.quaternion.premultiply(rotation);
          }
        }
      }
    }
  }

  const examples = [0x167dc9, 0x48a5f4, 0x68c2ef].map((color, i) => {
    const material = glass(color), links = {};
    for (const id of unique) links[id] = mesh(geos[id], material, 6);
    const points = Array.from({ length: fingers }, () => new V());
    return { links, material, points, color: new T.Color(color), i };
  });
  const gold = new T.Color(amber);
  const windows = [windowData(0), windowData(1)];
  const previous = new V();
  const first = 7.4, second = 3.7, replay = 3.6;
  function phase(el) {
    if (el >= first + second) {
      const u = Math.min(1, (el - first - second) / replay);
      return { t: T.MathUtils.lerp(frames[2], end, u), replay: true, label: "Execution" };
    }
    const w = el < first ? 0 : 1, u = w ? (el - first) / second : el / first;
    const progress = T.MathUtils.clamp((u - .265) * rounds / .42, 0, rounds);
    const r = Math.min(rounds - 1, Math.floor(progress));
    const select = smooth(u, .685, .76), apply = smooth(u, .835, 1);
    const shift = r === 0 ? 1 : smooth(progress - r, 0, .43);
    const label = u < .075 ? (w ? "Replan" : "Target path") : u >= .835 ? "Execute 0.15 s" :
      u >= .685 ? "Selected motion" : `Round ${r + 1} / ${rounds}`;
    return { w, u, r, shift, select, apply, label, t: T.MathUtils.lerp(frames[w], frames[w + 1], apply) };
  }

  function draw(s) {
    group.visible = !!s;
    if (!s) return;
    target.visible = !s.replay;
    if (s.replay) {
      for (const e of examples) {
        for (const id of unique) e.links[id].visible = false;
      }
      refAt(s.t, cursor);
      return;
    }
    const { w, u, r, shift, select } = s;
    const base = frames[w];
    refAt(base + horizon * fps, target);
    target.material.uniforms.alpha.value = .62 * (1 - smooth(u, .86, 1));
    const fade = 1 - smooth(u, .835, .965);
    for (const e of examples) {
      // Stagger the previews along their own trajectories. Otherwise the
      // nearly coincident hands hide one another through most of the lift.
      const start = .065 + e.i * .055;
      const sweep = smooth(u, start, .355 + e.i * .16);
      const sample = sweep * horizon, f = base + sample * fps;
      const a = Math.min(steps - 2, Math.floor(sweep * (steps - 1)));
      const blend = (sample - times[a]) / (times[a + 1] - times[a]);
      const index = select && !e.i ? rounds : r;
      const seq = windows[w][index][e.i];
      const transition = index === rounds ? select : shift;
      const opacity = fade * smooth(u, start, start + .065) * (e.i ? (1 - select) * (.95 - .1 * r) : 1);
      for (let i = 0; i < fingers; ++i) e.points[i].lerpVectors(seq[a][i], seq[a + 1][i], blend);
      if (!e.i) refAt(f, cursor);
      if (transition < 1) {
        const prev = windows[w][index - 1][e.i];
        for (let i = 0; i < fingers; ++i) {
          previous.lerpVectors(prev[a][i], prev[a + 1][i], blend);
          e.points[i].lerp(previous, 1 - transition);
        }
      }
      fitHand(e.links, e.points, f);
      for (const id of unique) e.links[id].visible = opacity > .005;
      e.material.uniforms.alpha.value = opacity * (e.i ? .50 : .78 + .22 * select);
      e.material.uniforms.tint.value.copy(e.color).lerp(gold, select);
    }
  }
  return { start: frames[0], preview: first * .32, hold: first + second + replay, phase, draw, subjects };
};
