import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { buildModelRig } from './modelRig';

const mesh = (
  sx: number,
  sy: number,
  sz: number,
  offset: [number, number, number] = [0, 0, 0],
) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz));
  m.position.set(offset[0], offset[1], offset[2]);
  const group = new THREE.Group();
  group.add(m);
  return group;
};

const bounds = (node: THREE.Object3D) => {
  const box = new THREE.Box3().setFromObject(node);
  return {
    box,
    size: box.getSize(new THREE.Vector3()),
    center: box.getCenter(new THREE.Vector3()),
  };
};

const near = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

const pos0 = { x: 0, y: 0, z: 0 };

void test('largest dimension equals defaultSize and center sits at the origin', () => {
  for (const size of [1, 2.5, 0.1, 10]) {
    const { root } = buildModelRig(mesh(4, 2, 1, [7, -3, 5]), {
      defaultSize: size,
      position: pos0,
    });
    const { size: s, center } = bounds(root);
    near(Math.max(s.x, s.y, s.z), size);
    near(center.x, 0);
    near(center.y, 0);
    near(center.z, 0);
  }
});

void test('model center follows the position in world units', () => {
  const { root } = buildModelRig(mesh(1, 1, 1, [3, 3, 3]), {
    defaultSize: 2,
    position: { x: 1, y: -2, z: 0.5 },
  });
  const { center } = bounds(root);
  near(center.x, 1);
  near(center.y, -2);
  near(center.z, 0.5);
});

void test('native size 0.001, 1 and 1000 give identical normalized bounds', () => {
  const results = [0.001, 1, 1000].map((k) => {
    const { root } = buildModelRig(mesh(2 * k, k, k, [5 * k, 0, 0]), {
      defaultSize: 1.5,
      position: { x: 0.5, y: 0, z: 0 },
    });
    return bounds(root);
  });
  for (const r of results) {
    near(r.size.x, results[0]!.size.x);
    near(r.size.y, results[0]!.size.y);
    near(r.size.z, results[0]!.size.z);
    near(r.center.x, results[0]!.center.x);
    near(r.box.min.y, results[0]!.box.min.y);
  }
});

void test('non-uniform meshes keep their proportions', () => {
  const { root } = buildModelRig(mesh(8, 4, 2), {
    defaultSize: 3,
    position: pos0,
  });
  const { size } = bounds(root);
  near(size.x / size.y, 2);
  near(size.y / size.z, 2);
});

void test('rotating root keeps the centered model centered at the origin', () => {
  const { root } = buildModelRig(mesh(4, 2, 1, [9, 9, 9]), {
    defaultSize: 1,
    position: pos0,
  });
  root.rotation.y = 1.234;
  root.rotation.x = 0.4;
  const { center } = bounds(root);
  near(center.x, 0, 1e-6);
  near(center.y, 0, 1e-6);
  near(center.z, 0, 1e-6);
});

void test('a positioned model orbits about the origin, not its own center', () => {
  const { root } = buildModelRig(mesh(1, 1, 1), {
    defaultSize: 1,
    position: { x: 2, y: 0, z: 0 },
  });
  root.rotation.y = Math.PI;
  const { center } = bounds(root);
  near(center.x, -2, 1e-6);
});

void test('an empty or degenerate object does not produce non-finite transforms', () => {
  const { root, holder } = buildModelRig(new THREE.Group(), {
    defaultSize: 1,
    position: pos0,
  });
  root.updateWorldMatrix(true, true);
  assert.ok(holder.matrix.elements.every(Number.isFinite));
  assert.ok(root.children[0] === holder);
});

void test('rig exposes the normalized bounding radius independent of Default Size', () => {
  for (const size of [0.5, 3]) {
    const { radius } = buildModelRig(mesh(4, 2, 1, [9, 0, 0]), {
      defaultSize: size,
      position: pos0,
    });
    near(radius, Math.sqrt(16 + 4 + 1) / 2 / 4);
  }
  assert.equal(
    buildModelRig(new THREE.Group(), { defaultSize: 1, position: pos0 }).radius,
    0,
  );
});
