import type * as THREE from 'three';

export function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
      mesh.geometry.dispose();
    }
    const material = mesh.material;
    if (Array.isArray(material)) {
      material.forEach((m) => m.dispose());
    } else if (material && typeof material.dispose === 'function') {
      material.dispose();
    }
  });
}

export function disposeRenderer(renderer: THREE.WebGLRenderer): void {
  try {
    renderer.dispose();
  } catch {
    // ignore teardown errors
  }
}
