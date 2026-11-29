import * as THREE from 'three';

function paintGrid(widthMeters: number, depthMeters: number): THREE.CanvasTexture {
  const sheet = document.createElement('canvas');
  const density = 1024 / Math.max(widthMeters, depthMeters);
  sheet.width = Math.max(1, Math.round(widthMeters * density));
  sheet.height = Math.max(1, Math.round(depthMeters * density));
  const context = sheet.getContext('2d');
  if (context === null) throw new Error('Could not paint the workbench mat');

  const { width, height } = sheet;
  const surface = context.createLinearGradient(0, 0, width, height);
  surface.addColorStop(0, '#252424');
  surface.addColorStop(1, '#1b1a1a');
  context.fillStyle = surface;
  context.fillRect(0, 0, width, height);

  const grid = density * 0.01;
  const inset = Math.min(grid * 0.8, width / 6, height / 6);
  const drawGridLine = (index: number, fromX: number, fromY: number, toX: number, toY: number) => {
    context.strokeStyle = index % 5 === 0 ? '#544a3c' : '#363231';
    context.lineWidth = index % 5 === 0 ? 1.2 : 0.8;
    context.beginPath();
    context.moveTo(fromX, fromY);
    context.lineTo(toX, toY);
    context.stroke();
  };
  for (let index = 0; index * grid < width / 2 - inset; index++) {
    const x = index * grid;
    drawGridLine(index, width / 2 + x, inset, width / 2 + x, height - inset);
    if (index > 0) drawGridLine(index, width / 2 - x, inset, width / 2 - x, height - inset);
  }
  for (let index = 0; index * grid < height / 2 - inset; index++) {
    const y = index * grid;
    drawGridLine(index, inset, height / 2 + y, width - inset, height / 2 + y);
    if (index > 0) drawGridLine(index, inset, height / 2 - y, width - inset, height / 2 - y);
  }
  context.strokeStyle = '#60503c';
  context.lineWidth = 1.5;
  context.strokeRect(inset, inset, width - inset * 2, height - inset * 2);
  context.strokeStyle = '#3b332b';
  context.strokeRect(1, 1, width - 2, height - 2);

  const texture = new THREE.CanvasTexture(sheet);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function createBuildMat(width: number, depth: number): THREE.Group {
  const mat = new THREE.Group();
  const geometry = new THREE.PlaneGeometry(width, depth);
  const surface = new THREE.MeshBasicMaterial({ map: paintGrid(width, depth), toneMapped: false });
  const top = new THREE.Mesh(geometry, surface);
  top.rotation.x = -Math.PI / 2;
  const shadow = new THREE.Mesh(geometry, new THREE.ShadowMaterial({ opacity: 0.47 }));
  shadow.receiveShadow = true;
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.0001;
  const thickness = 0.003;
  const backing = new THREE.Mesh(
    new THREE.BoxGeometry(width, thickness, depth),
    new THREE.MeshBasicMaterial({ color: '#1d1916', toneMapped: false }),
  );
  backing.position.y = -thickness * 0.5 - 0.0001;
  mat.add(backing, top, shadow);
  return mat;
}
