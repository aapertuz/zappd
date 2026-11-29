import * as THREE from 'three';

import { isComponentId, type BuildGuide, type ComponentId } from '@/shared/domain';

import type { BuildSceneFrame } from './types';

type MaterialState = {
  readonly material: THREE.Material;
  readonly opacity: number;
  readonly transparent: boolean;
  readonly depthWrite: boolean;
};

type BuildPart = {
  readonly object: THREE.Group;
  readonly matPosition: THREE.Vector3;
  readonly matRotation: THREE.Quaternion;
  readonly footprint: THREE.Box3;
  readonly bounds: THREE.Box3;
  readonly center: THREE.Vector3;
  readonly materials: readonly MaterialState[];
};

export type BuildModel = {
  readonly pieces: THREE.Group;
  readonly assembly: THREE.Group;
  readonly assemblyBounds: THREE.Box3;
  readonly parts: ReadonlyMap<ComponentId, BuildPart>;
  readonly inventoryTop: number;
};

function componentOwner(mesh: THREE.Mesh): ComponentId | undefined {
  let node: THREE.Object3D | null = mesh;
  while (node !== null) {
    const id: unknown = node.userData.componentId;
    if (isComponentId(id)) return id;
    node = node.parent;
  }
  return undefined;
}

function isMesh(object: THREE.Object3D): object is THREE.Mesh {
  return 'isMesh' in object && object.isMesh === true;
}

function captureMaterial(material: THREE.Material): MaterialState {
  return {
    material,
    opacity: material.opacity,
    transparent: material.transparent,
    depthWrite: material.depthWrite,
  };
}

function staticMesh(mesh: THREE.Mesh, material: THREE.Material | THREE.Material[]) {
  const copy = new THREE.Mesh(mesh.geometry, material);
  copy.matrixAutoUpdate = false;
  copy.matrix.copy(mesh.matrixWorld);
  copy.matrixWorldNeedsUpdate = true;
  copy.castShadow = true;
  return copy;
}

export function bindBuildModel(
  source: THREE.Group,
  workbench: BuildGuide['workbench'],
): BuildModel {
  const meshesById = new Map<ComponentId, THREE.Mesh[]>();
  source.updateMatrixWorld(true);
  source.traverse((object) => {
    if (!isMesh(object)) return;
    const owner = componentOwner(object);
    if (owner === undefined) return;
    const meshes = meshesById.get(owner) ?? [];
    meshes.push(object);
    meshesById.set(owner, meshes);
  });

  const pieces = new THREE.Group();
  let inventoryTop = 0;
  const assembly = new THREE.Group();
  const assemblyBounds = new THREE.Box3();
  const parts = new Map<ComponentId, BuildPart>();
  const placements = workbench.placements.map((placement) => {
    const { componentId } = placement;
    const meshes = meshesById.get(componentId);
    if (meshes === undefined) {
      throw new Error(`No GLB mesh with componentId ${componentId}`);
    }
    return { ...placement, meshes };
  });

  for (const { componentId, xMeters, zMeters, rotationDeg, meshes } of placements) {
    const object = new THREE.Group();
    const materialCopies = new Map<THREE.Material, MaterialState>();
    function cloneMaterial(original: THREE.Material) {
      const state = materialCopies.get(original) ?? captureMaterial(original.clone());
      materialCopies.set(original, state);
      return state.material;
    }
    for (const mesh of meshes) {
      const material = Array.isArray(mesh.material)
        ? mesh.material.map(cloneMaterial)
        : cloneMaterial(mesh.material);
      object.add(staticMesh(mesh, material));
    }

    const bounds = new THREE.Box3().setFromObject(object, true);
    assemblyBounds.union(bounds);
    object.rotation.y = THREE.MathUtils.degToRad(rotationDeg);
    object.updateMatrixWorld(true);
    const footprint = new THREE.Box3().setFromObject(object, true);
    const center = footprint.getCenter(new THREE.Vector3());
    object.position.set(xMeters - center.x, 0.0004 - footprint.min.y, zMeters - center.z);
    object.updateMatrixWorld(true);
    footprint.translate(object.position);
    inventoryTop = Math.max(inventoryTop, footprint.max.y);
    pieces.add(object);
    parts.set(componentId, {
      object,
      matPosition: object.position.clone(),
      matRotation: object.quaternion.clone(),
      footprint,
      bounds,
      center: bounds.getCenter(new THREE.Vector3()),
      materials: [...materialCopies.values()],
    });
  }
  return { pieces, assembly, assemblyBounds, parts, inventoryTop };
}

function ease(t: number, from: number, to: number): number {
  return THREE.MathUtils.smoothstep(t, from, to);
}

function layerOpacity(part: BuildPart, multiplier: number) {
  for (const { material, opacity, transparent, depthWrite } of part.materials) {
    material.opacity = opacity * multiplier;
    material.depthWrite = depthWrite && multiplier === 1;
    const blend = transparent || multiplier < 1;
    if (material.transparent !== blend) {
      material.transparent = blend;
      material.needsUpdate = true;
    }
  }
}

export function applyBuildFrame(model: BuildModel, frame: BuildSceneFrame) {
  model.assembly.updateWorldMatrix(true, false);
  const assemblyMatrix = model.assembly.matrixWorld;
  const orientation = model.assembly.getWorldQuaternion(new THREE.Quaternion());
  const origin = model.assembly.getWorldPosition(new THREE.Vector3());
  const installed = new THREE.Box3();
  const bounds = new THREE.Box3();
  for (const id of frame.installedIds) {
    const part = model.parts.get(id);
    if (part) installed.union(bounds.copy(part.bounds).applyMatrix4(assemblyMatrix));
  }
  const active = frame.placement;
  const incoming = active && model.parts.get(active.track.componentId);
  let support = installed.isEmpty() ? 0 : -installed.min.y;
  if (incoming && active) {
    const { track, progress } = active;
    const destination = incoming.center.clone().applyMatrix4(assemblyMatrix);
    const finalBounds = incoming.bounds.clone().applyMatrix4(assemblyMatrix);
    const offset = new THREE.Vector3(...track.insertionAxis)
      .applyQuaternion(orientation)
      .multiplyScalar(-track.approachMeters);
    if (installed.isEmpty()) support = -finalBounds.min.y;
    const resting = Math.max(support, -finalBounds.min.y);
    const underside = offset.y < -0.000001;
    const elevated = Math.max(resting, -finalBounds.min.y - offset.y + (underside ? 0.002 : 0));
    support = THREE.MathUtils.lerp(support, elevated, ease(progress, 0, 0.15));
    support = THREE.MathUtils.lerp(support, resting, ease(progress, 0.89, 1));
    destination.y += elevated;
    const aligned = destination.clone().add(offset);
    const pickup = incoming.center
      .clone()
      .applyQuaternion(incoming.matRotation)
      .add(incoming.matPosition);
    const halfHeight = destination.y - elevated - finalBounds.min.y;
    const transitHeight =
      Math.max(
        model.inventoryTop,
        installed.isEmpty() ? 0 : installed.max.y + elevated,
        aligned.y - halfHeight,
      ) +
      halfHeight +
      0.012;
    const lifted = pickup.clone();
    lifted.y = Math.max(pickup.y, transitHeight);
    const entry = aligned.clone();
    if (underside && !installed.isEmpty()) {
      entry.x = installed.min.x - (finalBounds.max.x - destination.x) - 0.012;
    }
    const aboveEntry = entry.clone();
    aboveEntry.y = lifted.y;
    const current = pickup.clone().lerp(lifted, ease(progress, 0, 0.15));
    current.lerp(aboveEntry, ease(progress, 0.15, 0.55));
    current.lerp(entry, ease(progress, 0.55, 0.65));
    current.lerp(aligned, ease(progress, 0.65, 0.76));
    current.lerp(destination, ease(progress, 0.76, 0.89));
    current.y += (resting - elevated) * ease(progress, 0.89, 1);
    incoming.object.quaternion.slerpQuaternions(
      incoming.matRotation,
      orientation,
      ease(progress, 0.15, 0.52),
    );
    incoming.object.position
      .copy(current)
      .sub(incoming.center.clone().applyQuaternion(incoming.object.quaternion));
  }

  for (const [id, part] of model.parts) {
    if (frame.installedIds.has(id)) {
      part.object.position.copy(origin);
      part.object.position.y += support;
      part.object.quaternion.copy(orientation);
    } else if (part !== incoming) {
      part.object.position.copy(part.matPosition);
      part.object.quaternion.copy(part.matRotation);
    }
    layerOpacity(part, frame.dimmedIds.has(id) ? 0.55 : 1);
  }
  return support;
}
