import * as THREE from 'three';

export interface ModelRigOptions {
  defaultSize: number;
  position: { x: number; y: number; z: number };
}

export interface ModelRig {
  /** At the origin; the turntable rotates this node. */
  root: THREE.Group;
  /** Carries Model Position and Default Size. */
  holder: THREE.Group;
  /** Half the bounding-box diagonal of the normalized (1-unit) model. */
  radius: number;
}

/**
 * Wraps a loaded object in root > holder > object. The object is scaled so its
 * largest dimension is 1 and centered at the origin, independent of native
 * units; the holder then applies Default Size and Model Position in world
 * units relative to that 1-unit reference model.
 */
export const buildModelRig = (
  object: THREE.Object3D,
  { defaultSize, position }: ModelRigOptions,
): ModelRig => {
  object.position.set(0, 0, 0);
  object.scale.set(1, 1, 1);
  const box = new THREE.Box3().setFromObject(object);
  let radius = 0;
  if (!box.isEmpty()) {
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    const scale = maxDim > 0 ? 1 / maxDim : 1;
    const center = box.getCenter(new THREE.Vector3());
    radius = (size.length() * scale) / 2;
    object.scale.setScalar(scale);
    object.position.copy(center.multiplyScalar(-scale));
  }
  const holder = new THREE.Group();
  holder.position.set(position.x, position.y, position.z);
  holder.scale.setScalar(defaultSize);
  holder.add(object);
  const root = new THREE.Group();
  root.add(holder);
  return { root, holder, radius };
};
