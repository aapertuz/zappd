import * as THREE from 'three';

import { isComponentId, type BuildGuide, type ComponentId } from '@/shared/domain';

import type { BuildSceneFrame } from './types';

type MaterialState = {
  readonly material: THREE.Material;
  readonly opacity: number;
  readonly transparent: boolean;
  readonly depthWrite: boolean;
  readonly emissive: THREE.Color | null;
  readonly emissiveIntensity: number;
};

type BuildPart = {
  readonly inventory: THREE.Group;
  readonly footprint: THREE.Box3;
  readonly assembly: THREE.Group;
  readonly materials: readonly MaterialState[];
};

export type BuildModel = {
  readonly inventory: THREE.Group;
  readonly assembly: THREE.Group;
  readonly assemblyBounds: THREE.Box3;
  readonly parts: ReadonlyMap<ComponentId, BuildPart>;
};

const incomingGlow = new THREE.Color('#e5a149');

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
  const supportsEmissive = material instanceof THREE.MeshStandardMaterial;
  return {
    material,
    opacity: material.opacity,
    transparent: material.transparent,
    depthWrite: material.depthWrite,
    emissive: supportsEmissive ? material.emissive.clone() : null,
    emissiveIntensity: supportsEmissive ? material.emissiveIntensity : 0,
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

  const inventory = new THREE.Group();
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
    const laidOut = new THREE.Group();
    const installed = new THREE.Group();
    const materialCopies = new Map<THREE.Material, MaterialState>();
    function cloneMaterial(original: THREE.Material) {
      const state = materialCopies.get(original) ?? captureMaterial(original.clone());
      materialCopies.set(original, state);
      return state.material;
    }
    for (const mesh of meshes) {
      laidOut.add(staticMesh(mesh, mesh.material));
      const material = Array.isArray(mesh.material)
        ? mesh.material.map(cloneMaterial)
        : cloneMaterial(mesh.material);
      installed.add(staticMesh(mesh, material));
    }

    laidOut.rotation.y = THREE.MathUtils.degToRad(rotationDeg);
    const footprint = new THREE.Box3().setFromObject(laidOut, true);
    const center = footprint.getCenter(new THREE.Vector3());
    laidOut.position.set(xMeters - center.x, 0.0004 - footprint.min.y, zMeters - center.z);
    footprint.translate(laidOut.position);
    laidOut.updateMatrixWorld(true);
    assemblyBounds.union(new THREE.Box3().setFromObject(installed, true));
    inventory.add(laidOut);
    assembly.add(installed);
    parts.set(componentId, {
      inventory: laidOut,
      footprint,
      assembly: installed,
      materials: [...materialCopies.values()],
    });
  }

  return { inventory, assembly, assemblyBounds, parts };
}

export function applyBuildFrame(model: BuildModel, frame: BuildSceneFrame): void {
  model.inventory.visible = frame.cameraBlend < 1;
  model.assembly.visible = frame.cameraBlend > 0;
  const poses = new Map(frame.poses.map((pose) => [pose.componentId, pose]));
  for (const [id, part] of model.parts) {
    part.inventory.visible = frame.unbuiltIds.has(id);
    const pose = poses.get(id);
    part.assembly.visible = Boolean(pose && pose.opacity > 0);
    if (pose === undefined || pose.opacity === 0) continue;

    part.assembly.position.set(...pose.translationMeters);
    const distance = part.assembly.position.length();
    const glow = Math.min(distance * 28, 0.24);
    for (const state of part.materials) {
      const { material, opacity, transparent, depthWrite, emissive, emissiveIntensity } = state;
      material.opacity = opacity * pose.opacity;
      const nextTransparent = transparent || pose.opacity < 1;
      if (material.transparent !== nextTransparent) {
        material.transparent = nextTransparent;
        material.needsUpdate = true;
      }
      material.depthWrite = depthWrite && pose.opacity === 1;
      if (material instanceof THREE.MeshStandardMaterial && emissive) {
        material.emissive.copy(emissive).lerp(incomingGlow, glow);
        material.emissiveIntensity = emissiveIntensity + glow;
      }
    }
  }
}
