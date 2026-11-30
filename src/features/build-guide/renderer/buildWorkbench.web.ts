import * as THREE from 'three';

import {
  AERO_X4_BUILD_GUIDE_ID,
  toComponentId,
  type BuildGuide,
  type ComponentId,
} from '@/shared/domain';
import {
  addCadStudioLights,
  configureCadStudioRenderer,
  createCadStudioEnvironment,
  disposeObjectSubtree,
  positionCadStudioLights,
} from '@/shared/ui/cadStudio';

import type { CadDisplayStyle } from '@/features/assembly-explorer';

import { createBuildMat } from './buildMat';
import { applyBuildFrame, bindBuildModel } from './buildModel';
import type { BuildSceneFrame } from './types';

const plateId = toComponentId('comp_base_plate_lower');
const holderId = toComponentId('comp_quad_battery_pack');
const background = '#131212';
const thumbnailWidth = 192;
const thumbnailHeight = 108;
const inventoryRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
const assemblyRotation = new THREE.Quaternion().setFromEuler(
  new THREE.Euler(-0.64, 0.48, 0, 'YXZ'),
);

const corridorRotation = new THREE.Quaternion().setFromEuler(
  new THREE.Euler(-0.54, -0.14, 0, 'YXZ'),
);

function thumbnailFrames(guide: BuildGuide): [string, BuildSceneFrame][] {
  const installedIds = new Set<ComponentId>();
  const inventory: BuildSceneFrame = {
    stage: 'inventory',
    cameraBlend: 0,
    cameraTravel: 0,
    undersideView: false,
    installedIds: new Set(),
    dimmedIds: new Set(),
    highlightedIds: new Set(),
    placement: null,
    cue: null,
  };
  const entries: [string, BuildSceneFrame][] = [['parts', inventory]];
  for (const { slug, substeps } of guide.steps) {
    for (const { tracks } of substeps) {
      for (const { componentId } of tracks) installedIds.add(componentId);
    }
    entries.push([
      slug,
      {
        stage: installedIds.size > 0 ? 'assembly' : 'inventory',
        cameraBlend: installedIds.size > 0 ? 1 : 0,
        cameraTravel: installedIds.size > 0 ? 1 : 0,
        undersideView: guide.archetypeId === AERO_X4_BUILD_GUIDE_ID && slug === 'battery',
        installedIds: new Set(installedIds),
        dimmedIds: new Set(),
        highlightedIds: new Set(),
        placement: null,
        cue: null,
      },
    ]);
  }
  return entries;
}

export function createBuildWorkbench(
  renderer: THREE.WebGLRenderer,
  source: THREE.Group,
  guide: BuildGuide,
  displayStyles: ReadonlyMap<ComponentId, CadDisplayStyle> = new Map(),
) {
  const model = bindBuildModel(source, guide.workbench, displayStyles);
  const { widthMeters, depthMeters } = guide.workbench;
  const center = model.assemblyBounds.getCenter(new THREE.Vector3());
  const size = model.assemblyBounds.getSize(new THREE.Vector3());
  const buildWidth = Math.max(size.x, size.z) * 1.29;
  const buildDepth = Math.max(size.x, size.z) * 1.25;
  const tableSpacing = widthMeters / 2 + buildWidth / 2 + Math.max(widthMeters, buildWidth) * 0.17;
  const inventoryMat = createBuildMat(widthMeters, depthMeters);
  const assemblyMat = createBuildMat(buildWidth, buildDepth);
  assemblyMat.position.x = tableSpacing;
  model.assembly.position.set(tableSpacing - center.x, 0, -center.z);
  const assemblyTarget = new THREE.Vector3(tableSpacing, size.y * 0.32, 0);
  const inventoryTarget = new THREE.Vector3();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(background);
  scene.add(inventoryMat, assemblyMat, model.pieces, model.assembly);
  const isAero = guide.archetypeId === AERO_X4_BUILD_GUIDE_ID;
  const plate = isAero ? model.parts.get(plateId) : undefined;
  const holder = isAero ? model.parts.get(holderId) : undefined;
  const rest = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: '#655a47', roughness: 1 }),
  );
  rest.receiveShadow = true;
  scene.add(rest);
  configureCadStudioRenderer(renderer);
  const env = createCadStudioEnvironment(renderer);
  scene.environment = env.texture;
  const lights = addCadStudioLights(scene);
  const radius = Math.max(tableSpacing, widthMeters, depthMeters, size.y);
  positionCadStudioLights(lights, [tableSpacing / 2, 0, 0], Math.max(1, radius * 1.1));
  const { keyLight } = lights;
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.normalBias = 0.00045;
  keyLight.shadow.bias = -0.00008;
  Object.assign(keyLight.shadow.camera, {
    left: -radius,
    right: radius,
    top: radius,
    bottom: -radius,
    near: 0.01,
    far: 5 + radius * 3,
  });
  keyLight.shadow.camera.updateProjectionMatrix();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const camera = new THREE.PerspectiveCamera(19, 1, radius * 0.03, radius * 16);
  const target = new THREE.Vector3();
  const projection = new THREE.Vector3();
  const projectedBounds = new THREE.Box3();
  const inverseRotation = assemblyRotation.clone().invert();
  const pad = size.y * 0.55;
  for (const x of [-buildWidth / 2, buildWidth / 2]) {
    for (const z of [-buildDepth / 2, buildDepth / 2]) {
      projectedBounds.expandByPoint(projection.set(x, 0, z).applyQuaternion(inverseRotation));
    }
  }
  const buildView = projectedBounds.getSize(new THREE.Vector3());
  const thumbnails = thumbnailFrames(guide);
  const thumbnailCanvas = document.createElement('canvas');
  thumbnailCanvas.width = thumbnailWidth;
  thumbnailCanvas.height = thumbnailHeight;
  const thumbnailContext = thumbnailCanvas.getContext('2d');

  function draw(frame: BuildSceneFrame, aspect: number, zoom: number) {
    const support = applyBuildFrame(model, frame);
    rest.visible = false;
    const supported = frame.installedIds.has(holderId)
      ? holder
      : frame.installedIds.has(plateId)
        ? plate
        : undefined;
    if (supported) {
      let height = supported.bounds.min.y + support;
      if (frame.placement?.batch.tracks[0].componentId === holderId) {
        const lowest = Math.min(
          ...[...frame.installedIds].map((id) => model.parts.get(id)?.bounds.min.y ?? 0),
        );
        height =
          (supported.bounds.min.y - lowest) *
          (1 - THREE.MathUtils.smoothstep(frame.placement.progress, 0, 0.15));
      }
      if (height > 0.0001) {
        const footprint = supported.bounds.getSize(new THREE.Vector3());
        rest.visible = true;
        rest.scale.set(footprint.x * 0.28, height, footprint.z * 0.28);
        rest.position.set(
          model.assembly.position.x + supported.center.x,
          height / 2,
          model.assembly.position.z + supported.center.z,
        );
      }
    }
    const blend = frame.cameraBlend;
    const pan = frame.cameraTravel;
    const inventoryHeight = Math.max(depthMeters, widthMeters / aspect) * 1.17;
    const halfFov = THREE.MathUtils.degToRad(16);
    const contactDistance = Math.max(0.345, (size.x * 1.2) / (2 * aspect * Math.tan(halfFov)));
    const assemblyHeight = frame.undersideView
      ? 2 * contactDistance * Math.tan(halfFov)
      : Math.max(buildView.y + pad, buildView.x / aspect) * 1.16;
    assemblyTarget.y = frame.undersideView ? Math.max(0.028, support - 0.02) : size.y * 0.32;
    const batch = frame.placement?.batch;
    const grouped = batch?.kind === 'group';
    const pickupBounds = new THREE.Box3();
    for (const track of batch?.tracks ?? []) {
      const part = model.parts.get(track.componentId);
      if (part) pickupBounds.union(part.footprint);
    }
    const pickup = pickupBounds.isEmpty()
      ? inventoryTarget
      : pickupBounds.getCenter(new THREE.Vector3());
    if (grouped && !pickupBounds.isEmpty()) {
      pickup.x = pickupBounds.min.x;
    }
    const corridor = pickup.clone().lerp(assemblyTarget, grouped ? 0.5 : 0.46);
    corridor.y = size.y * 0.65;
    const span = pickup.distanceTo(assemblyTarget);
    const approach = grouped
      ? Math.max(...batch.tracks.map(({ approachMeters }) => approachMeters))
      : 0;
    const corridorHeight = Math.max(
      (span + size.x * (grouped ? 1.55 : 1.25) + approach) / aspect,
      size.y * 3.3,
      depthMeters * 0.92,
    );
    const halfHeight =
      THREE.MathUtils.lerp(
        THREE.MathUtils.lerp(inventoryHeight, corridorHeight, blend),
        assemblyHeight,
        pan,
      ) /
      (2 * zoom);
    target.lerpVectors(inventoryTarget, corridor, blend).lerp(assemblyTarget, pan);
    camera.quaternion.slerpQuaternions(inventoryRotation, corridorRotation, blend);
    const contactRotation = frame.undersideView
      ? new THREE.Quaternion().setFromEuler(
          new THREE.Euler(
            Math.asin(Math.min(1, (0.015 * zoom) / contactDistance)),
            THREE.MathUtils.degToRad(-8),
            0,
            'YXZ',
          ),
        )
      : assemblyRotation;
    camera.quaternion.slerp(contactRotation, pan);
    camera.fov = THREE.MathUtils.lerp(19, 32, blend);
    camera.aspect = aspect;
    const distance = halfHeight / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    camera.position.set(0, 0, distance).applyQuaternion(camera.quaternion).add(target);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }

  function captureThumbnail(index: number) {
    const frame = thumbnails[index];
    if (thumbnailContext === null || frame === undefined) return null;
    const ratio = renderer.getPixelRatio();
    const canvas = renderer.domElement;
    const width = Math.min(thumbnailWidth, canvas.width);
    const height = Math.min(thumbnailHeight, canvas.height);
    if (width === 0 || height === 0) return null;
    renderer.setViewport(0, 0, width / ratio, height / ratio);
    renderer.setScissor(0, 0, width / ratio, height / ratio);
    renderer.setScissorTest(true);
    try {
      draw(frame[1], width / height, 1.06);
      thumbnailContext.drawImage(
        canvas,
        0,
        canvas.height - height,
        width,
        height,
        0,
        0,
        thumbnailWidth,
        thumbnailHeight,
      );
      return [frame[0], thumbnailCanvas.toDataURL('image/webp', 0.81)] as const;
    } finally {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, canvas.width / ratio, canvas.height / ratio);
    }
  }

  return {
    model,
    draw,
    thumbnailCount: thumbnails.length,
    captureThumbnail,
    project(x: number, y: number, z: number) {
      return projection.set(x, y, z).project(camera);
    },
    dispose() {
      scene.add(source);
      disposeObjectSubtree(scene);
      keyLight.shadow.dispose();
      env.dispose();
    },
  };
}

export type BuildWorkbench = ReturnType<typeof createBuildWorkbench>;
