import * as THREE from 'three';

import { isComponentId, type BuildGuide, type ComponentId } from '@/shared/domain';

import type { CadDisplayStyle } from '@/features/assembly-explorer';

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

function applyDisplayStyle(
  material: THREE.Material,
  displayStyle: CadDisplayStyle | undefined,
): THREE.Material {
  if (displayStyle === undefined) return material;
  if (
    material instanceof THREE.MeshStandardMaterial ||
    material instanceof THREE.MeshPhysicalMaterial
  ) {
    material.color.set(displayStyle.colorHex);
    material.metalness = displayStyle.metalness;
    material.roughness = displayStyle.roughness;
    material.envMapIntensity = displayStyle.envMapIntensity;
    if (material instanceof THREE.MeshPhysicalMaterial) {
      material.clearcoat = displayStyle.clearcoat;
      material.clearcoatRoughness = displayStyle.clearcoatRoughness;
      material.ior = displayStyle.ior;
    }
    material.needsUpdate = true;
  }
  return material;
}

export function bindBuildModel(
  source: THREE.Group,
  workbench: BuildGuide['workbench'],
  displayStyles: ReadonlyMap<ComponentId, CadDisplayStyle> = new Map(),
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
    const displayStyle = displayStyles.get(componentId);
    const materialCopies = new Map<THREE.Material, MaterialState>();
    function cloneMaterial(original: THREE.Material) {
      const state =
        materialCopies.get(original) ??
        captureMaterial(applyDisplayStyle(original.clone(), displayStyle));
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

type Carry = {
  readonly pickup: THREE.Vector3;
  readonly entry: THREE.Vector3;
  readonly halfSize: THREE.Vector3;
  readonly bottom: number;
};

function pathsCross(first: Carry, second: Carry): boolean {
  const extents = first.halfSize.clone().add(second.halfSize);
  const overlap = new THREE.Box3(
    new THREE.Vector3(-extents.x, -1, -extents.z),
    new THREE.Vector3(extents.x, 1, extents.z),
  );
  const from = first.pickup.clone().sub(second.pickup).setY(0);
  const to = first.entry.clone().sub(second.entry).setY(0);
  if (overlap.containsPoint(from) || overlap.containsPoint(to)) return true;
  const delta = to.sub(from);
  const hit = new THREE.Ray(from, delta.clone().normalize()).intersectBox(
    overlap,
    new THREE.Vector3(),
  );
  return hit !== null && from.distanceToSquared(hit) < delta.lengthSq();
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
  const incoming = (active?.batch.tracks ?? []).flatMap((track) => {
    const part = model.parts.get(track.componentId);
    if (!part) return [];
    return [
      {
        part,
        bounds: part.bounds.clone().applyMatrix4(assemblyMatrix),
        offset: new THREE.Vector3(...track.insertionAxis)
          .applyQuaternion(orientation)
          .multiplyScalar(-track.approachMeters),
      },
    ];
  });
  let support = installed.isEmpty() ? 0 : -installed.min.y;
  if (active && incoming.length > 0) {
    const { progress } = active;
    const incomingRest = Math.max(...incoming.map(({ bounds: finalBounds }) => -finalBounds.min.y));
    if (installed.isEmpty()) support = incomingRest;
    const resting = Math.max(support, incomingRest);
    const elevated = Math.max(
      resting,
      ...incoming.map(
        ({ bounds: finalBounds, offset }) =>
          -finalBounds.min.y - offset.y + (offset.y < -0.000001 ? 0.002 : 0),
      ),
    );
    support = THREE.MathUtils.lerp(support, elevated, ease(progress, 0, 0.15));
    support = THREE.MathUtils.lerp(support, resting, ease(progress, 0.89, 1));

    const carries: Carry[] = [];
    const clearHeight = Math.max(
      model.inventoryTop,
      installed.isEmpty() ? 0 : installed.max.y + elevated,
    );
    for (const { part, bounds: finalBounds, offset } of incoming) {
      const destination = part.center.clone().applyMatrix4(assemblyMatrix);
      destination.y += elevated;
      const aligned = destination.clone().add(offset);
      const pickup = part.center.clone().applyQuaternion(part.matRotation).add(part.matPosition);
      const entry = aligned.clone();
      if (offset.y < -0.000001 && !installed.isEmpty()) {
        entry.x = installed.min.x - (finalBounds.max.x - destination.x) - 0.012;
      }
      const halfSize = finalBounds.getSize(new THREE.Vector3()).multiplyScalar(0.5);
      halfSize.max(part.footprint.getSize(new THREE.Vector3()).multiplyScalar(0.5));
      if (part.matRotation.angleTo(orientation) > 0.000001) {
        halfSize.x = halfSize.z = Math.hypot(halfSize.x, halfSize.z);
      }
      const carry: Carry = {
        pickup,
        entry,
        halfSize,
        bottom: Math.max(clearHeight, aligned.y - halfSize.y) + 0.012,
      };
      let bottom = carry.bottom;
      for (const other of carries) {
        if (pathsCross(carry, other))
          bottom = Math.max(bottom, other.bottom + other.halfSize.y * 2 + 0.002);
      }
      carries.push({ ...carry, bottom });

      const lifted = pickup.clone();
      lifted.y = Math.max(pickup.y, bottom + halfSize.y);
      const aboveEntry = entry.clone();
      aboveEntry.y = lifted.y;
      const current = pickup.clone().lerp(lifted, ease(progress, 0, 0.15));
      current.lerp(aboveEntry, ease(progress, 0.15, 0.55));
      current.lerp(entry, ease(progress, 0.55, 0.65));
      current.lerp(aligned, ease(progress, 0.65, 0.76));
      current.lerp(destination, ease(progress, 0.76, 0.89));
      current.y += (resting - elevated) * ease(progress, 0.89, 1);
      part.object.quaternion.slerpQuaternions(
        part.matRotation,
        orientation,
        ease(progress, 0.15, 0.52),
      );
      part.object.position
        .copy(current)
        .sub(part.center.clone().applyQuaternion(part.object.quaternion));
    }
  }

  for (const [id, part] of model.parts) {
    if (frame.installedIds.has(id)) {
      part.object.position.copy(origin);
      part.object.position.y += support;
      part.object.quaternion.copy(orientation);
    } else if (!incoming.some((placement) => placement.part === part)) {
      part.object.position.copy(part.matPosition);
      part.object.quaternion.copy(part.matRotation);
    }
    layerOpacity(part, frame.dimmedIds.has(id) ? 0.55 : 1);
  }
  return support;
}
