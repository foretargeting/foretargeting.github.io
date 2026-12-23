// Recheck scale when moving between displays. Three r128 floors the buffer
// dimensions, so rounding them up here can reallocate the canvas every frame.
FT.sizeGrasp = function (renderer, w, h) {
  const canvas = renderer.domElement;
  const ratio = Math.min(2, Math.max(1.5, window.devicePixelRatio || 1));
  if (ratio !== renderer.getPixelRatio() || canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio)) {
    renderer.setDrawingBufferSize(w, h, ratio);
  }
};

/* Fit a grasp in the usable part of a perspective view. In a comparison both
   hands share the same camera, including when one of them drops the object. */
FT.graspCamera = function (camera) {
  const T = THREE;
  const right = new T.Vector3(), up = new T.Vector3(), origin = new T.Vector3();
  const basis = new T.Matrix4(), matrix = new T.Matrix4(), p = new T.Vector3();
  const center = new T.Vector3();
  let distance = 0;
  return (direction, meshes, top, bottom, reset = false) => {
    right.set(direction.z, 0, -direction.x).normalize();
    up.crossVectors(direction, right);
    basis.makeBasis(right, up, direction).transpose();
    const tan = Math.tan(camera.fov * Math.PI / 360);
    const sx = tan * camera.aspect * .88, sy = tan * (1 - top - bottom);
    let xmin = Infinity, ymin = Infinity, zmin = Infinity;
    let xmax = -Infinity, ymax = -Infinity, zmax = -Infinity;
    // For each point the required margin grows with its depth towards the eye.
    // Sample the surface of the posed meshes, excluding the floor and shadows.
    for (const mesh of meshes) {
      const pos = mesh.geometry.attributes.position;
      if (!mesh.visible || !pos) continue;
      matrix.multiplyMatrices(basis, mesh.matrixWorld);
      const stride = Math.max(1, Math.floor(pos.count / 160));
      for (let i = 0; i < pos.count; i += stride) {
        p.fromBufferAttribute(pos, i).applyMatrix4(matrix);
        xmin = Math.min(xmin, p.x - sx * p.z);
        xmax = Math.max(xmax, p.x + sx * p.z);
        ymin = Math.min(ymin, p.y - sy * p.z);
        ymax = Math.max(ymax, p.y + sy * p.z);
        zmin = Math.min(zmin, p.z);
        zmax = Math.max(zmax, p.z);
      }
    }
    if (!Number.isFinite(zmin)) return;
    const z = (zmin + zmax) / 2;
    const fit = Math.max((xmax - xmin) / (2 * sx), (ymax - ymin) / (2 * sy)) - z;
    const snap = reset || !distance;
    distance = snap ? fit : Math.max(fit, distance + (fit - distance) * .08);
    origin.copy(right).multiplyScalar((xmin + xmax) / 2)
      .addScaledVector(up, (ymin + ymax) / 2 + (top - bottom) * tan * distance)
      .addScaledVector(direction, z);
    center.lerp(origin, snap ? 1 : .22);
    camera.position.copy(center).addScaledVector(direction, distance);
    camera.lookAt(center);
  };
};
