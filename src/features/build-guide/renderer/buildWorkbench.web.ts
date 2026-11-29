import * as THREE from 'three';

import type { BuildGuide, ComponentId } from '@/shared/domain';
import {
  addCadStudioLights,
  configureCadStudioRenderer,
  createCadStudioEnvironment,
  disposeObjectSubtree,
  positionCadStudioLights,
} from '@/shared/ui/cadStudio';

import { createBuildMat } from './buildMat';
import { applyBuildFrame, bindBuildModel } from './buildModel';
import type { BuildSceneFrame } from './types';

const background = '#131212';
const thumbnailWidth = 192;
const thumbnailHeight = 108;
const inventoryRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
const assemblyRotation = new THREE.Quaternion().setFromEuler(
  new THREE.Euler(-0.64, 0.48, 0, 'YXZ'),
);

function thumbnailFrames(guide: BuildGuide): [string, BuildSceneFrame][] {
  const installedIds = new Set<ComponentId>();
  const inventory: BuildSceneFrame = {
    stage: 'inventory',
    cameraBlend: 0,
    unbuiltIds: new Set(guide.workbench.placements.map(({ componentId }) => componentId)),
    highlightedIds: new Set(),
    poses: [],
  };
  const entries: [string, BuildSceneFrame][] = [['parts', inventory]];
  for (const { slug, substeps } of guide.steps) {
    for (const { tracks } of substeps) {
      for (const { componentId } of tracks) installedIds.add(componentId);
    }
    entries.push([
      slug,
      {
        stage: 'assembly',
        cameraBlend: 1,
        unbuiltIds: new Set(),
        highlightedIds: new Set(),
        poses: [...installedIds].map((componentId) => ({
          componentId,
          translationMeters: [0, 0, 0],
          opacity: 1,
        })),
      },
    ]);
  }
  return entries;
}

export function createBuildWorkbench(
  renderer: THREE.WebGLRenderer,
  source: THREE.Group,
  guide: BuildGuide,
) {
  const model = bindBuildModel(source, guide.workbench);
  const { widthMeters, depthMeters } = guide.workbench;
  const center = model.assemblyBounds.getCenter(new THREE.Vector3());
  const size = model.assemblyBounds.getSize(new THREE.Vector3());
  const buildWidth = Math.max(size.x, size.z) * 1.29;
  const buildDepth = Math.max(size.x, size.z) * 1.25;
  const tableSpacing = widthMeters / 2 + buildWidth / 2 + Math.max(widthMeters, buildWidth) * 0.17;
  const inventoryMat = createBuildMat(widthMeters, depthMeters);
  const assemblyMat = createBuildMat(buildWidth, buildDepth);
  assemblyMat.position.x = tableSpacing;
  model.assembly.position.set(
    tableSpacing - center.x,
    -model.assemblyBounds.min.y + 0.001,
    -center.z,
  );
  const assemblyTarget = new THREE.Vector3(tableSpacing, size.y * 0.32, 0);
  const inventoryTarget = new THREE.Vector3();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(background);
  scene.add(inventoryMat, assemblyMat, model.inventory, model.assembly);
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

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.001, radius * 12);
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
    applyBuildFrame(model, frame);
    inventoryMat.visible = model.inventory.visible;
    assemblyMat.visible = model.assembly.visible;
    const blend = frame.cameraBlend;
    const inventoryHeight = Math.max(depthMeters, widthMeters / aspect) * 1.17;
    const assemblyHeight = Math.max(buildView.y + pad, buildView.x / aspect) * 1.16;
    const halfHeight = THREE.MathUtils.lerp(inventoryHeight, assemblyHeight, blend) / (2 * zoom);
    target.lerpVectors(inventoryTarget, assemblyTarget, blend);
    camera.quaternion.slerpQuaternions(inventoryRotation, assemblyRotation, blend);
    camera.position
      .set(0, 0, radius * 4)
      .applyQuaternion(camera.quaternion)
      .add(target);
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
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
