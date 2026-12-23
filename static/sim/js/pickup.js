/* Keyboard shortcuts for coordinated hand motions. The planner only writes wrist
   and finger controls. All object motion still comes from the world model. */
window.ManoPickup = (function (T) {
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi));
  const ramp = (time, duration) => clamp(time / duration, 0, 1);
  const ease = t => t * t * (3 - 2 * t);

  function bounds(points, pose) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < points.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const k = j * 4;
        const value = pose[k] * points[i] + pose[k+1] * points[i+1] + pose[k+2] * points[i+2] + pose[k+3];
        min[j] = Math.min(min[j], value);
        max[j] = Math.max(max[j], value);
      }
    }
    return { min, max, originX: pose[3], originY: pose[7] };
  }

  // Estimate the in-plane rotation relative to the original scan. Measure
  // the span in this frame, so a rotated book still has the same two edges.
  function graspFrame(points, pose, rest) {
    let cos = 0, sin = 0;
    for (let i = 0; i < 3; i++) {
      cos += pose[i] * rest[i] + pose[i+4] * rest[i+4];
      sin += pose[i+4] * rest[i] - pose[i] * rest[i+4];
    }
    let angle = Math.atan2(sin, cos);
    // Swap equivalent ends instead of crossing the wrists.
    if (Math.abs(angle) > Math.PI / 2) angle -= Math.sign(angle) * Math.PI;
    const c = Math.cos(angle), s = Math.sin(angle), local = pose.slice();
    for (let j = 0; j < 4; j++) {
      local[j] = c * pose[j] + s * pose[j+4];
      local[j+4] = c * pose[j+4] - s * pose[j];
    }
    return { ...bounds(points, local), angle };
  }

  // Hand presets are based on dimensions in metres. Roll and turn are in
  // degrees per wrist, grip is the fraction of the recorded closing motion.
  function grasp(width, depth, height) {
    // On a curved object the midpoint of the bounding box can be empty.
    // Approach the scan origin instead, across the short axis for small items.
    if (width > .138 && depth < .1 && height < .05 && height >= .027)
      return { atOrigin: true, z: .02, roll: 0, yaw: 0, grip: .73 };
    if (width > 1.4 * depth && width < .1 && depth < .06 && height < .05)
      return { atOrigin: true, z: .02, roll: 0, yaw: 90, grip: .82 };
    if (width > .138 && depth < .08 && height >= .027) return { roll: 0, yaw: 0, grip: .8 };
    if (height > .15 && height < .19 && depth < .04) return { z: .128, roll: 0, yaw: 0, grip: .77 };
    if (width > .138) {
      if (height >= .065) return { inset: .026, roll: 22, yaw: 30, grip: .67 };
      if (height < .027 && width < .2) return { inset: .038, roll: 30, yaw: -42, grip: .68, y: .022 };
      if (height < .027) return { inset: .038, roll: 28, yaw: -30, grip: .7, y: -.004 };
      return { inset: .026, roll: 32, yaw: -30, grip: .68, y: .008 };
    }
    if (width < .07 && depth < .04) return { x: .027, roll: 0, yaw: 0, grip: .88 };
    return { roll: 0, yaw: 0, grip: clamp(1.10 - 5 * width, .55, .93) };
  }

  function plan(hands, box, desk) {
    const { min, max, angle = 0 } = box;
    const width = max[0] - min[0], height = max[2] - min[2];
    const preset = grasp(width, max[1] - min[1], height);
    const both = !!preset.inset;
    const x = preset.atOrigin ? box.originX : (min[0] + max[0]) / 2 + (preset.x || 0);
    const y = preset.atOrigin ? box.originY : (min[1] + max[1]) / 2 + (preset.y || 0);
    const z = desk + (preset.z ?? (both && height < .065 ? .012 : clamp(height * .52, .018, .115)));
    const spread = both ? width / 2 - preset.inset : 0;
    const rotation = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), angle);
    const targets = {};
    for (const side of both ? ['left', 'right'] : ['left']) {
      const h = hands[side], sign = side === 'left' ? -1 : 1;
      const turn = (axis, deg) => new T.Quaternion().setFromAxisAngle(axis, sign * deg * Math.PI / 180);
      const q = rotation.clone().multiply(h.readyQ).multiply(turn(h.axes.dir, preset.roll)).multiply(turn(h.axes.normal, preset.yaw));
      const p = new T.Vector3(x + sign * spread, y, z).applyQuaternion(rotation).sub(h.grasp.clone().applyQuaternion(q));
      targets[side] = { p, q, grip: preset.grip };
    }
    return targets;
  }

  function pick(hands, targets) {
    const paths = Object.keys(targets).map(side => {
      const c = hands[side].ctl, to = targets[side];
      const above = to.p.clone();
      above.z += .11;
      return { c, to, above, p: c.p.clone(), q: c.q.clone(), gs: c.gs.slice() };
    });
    return t => {
      const approach = ease(ramp(t, .55)), elapsed = t - .55;
      const down = ramp(elapsed, .48), close = ramp(elapsed - .28, .48), lift = ramp(elapsed - .88, .64);
      for (const { c, to, above, p, q, gs } of paths) {
        c.p.copy(p).lerp(above, approach).lerp(to.p, down);
        c.p.z += .12 * lift;
        c.q.copy(q).slerp(to.q, approach);
        for (let j = 0; j < 5; j++) c.gs[j] = gs[j] * (1 - approach) + to.grip * close;
      }
      return elapsed < .28 ? 'Reaching' : elapsed < .88 ? 'Closing' : lift < 1 ? 'Lifting' : '';
    };
  }

  function release(hands, sides, lowerBy) {
    const paths = sides.map(side => {
      const c = hands[side].ctl;
      return { c, p: c.p.clone(), gs: c.gs.slice() };
    });
    const duration = lowerBy / .18;
    return t => {
      const lower = duration ? ramp(t, duration) : 0;
      const open = ease(ramp(t - duration, .38));
      const retreat = duration ? ease(ramp(t - duration - .3, .42)) : 0;
      for (const { c, p, gs } of paths) {
        c.p.copy(p);
        c.p.z += .09 * retreat - lowerBy * lower;
        for (let j = 0; j < 5; j++) c.gs[j] = gs[j] * (1 - open);
      }
      return lower < 1 && duration ? 'Lowering' : open < 1 ? 'Opening' : duration && retreat < 1 ? 'Moving clear' : '';
    };
  }

  return { bounds, graspFrame, plan, pick, release };
})(THREE);
