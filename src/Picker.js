import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

const meshVertex = /* glsl */`
  #include <skinning_pars_vertex>
  void main() {
    #include <skinbase_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
  }
`;

const pointVertex = /* glsl */`
  uniform float uSize;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uSize;
  }
`;

const meshFragment = /* glsl */`
  uniform vec3 uId;
  void main() { gl_FragColor = vec4(uId, 1.0); }
`;

const pointFragment = /* glsl */`
  uniform vec3 uId;
  void main() {
    if (length(gl_PointCoord - 0.5) > 0.5) discard;
    gl_FragColor = vec4(uId, 1.0);
  }
`;

const encodeId = id => new THREE.Vector3(id & 255, (id >> 8) & 255, (id >> 16) & 255).divideScalar(255);

function isVisible(object) {
  for (let o = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/**
 * GPU picking. The ID buffer uses CSS pixel resolution, so line widths,
 * point sizes and tolerance are all expressed in CSS pixels.
 * Overlay proxies are drawn on top of the scene, like "in front" helpers.
 */
export class Picker {
  constructor(renderer, camera) {
    this.renderer = renderer;
    this.camera = camera;
    this.tolerance = 5;

    this.target = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter
    });
    this.scene = new THREE.Scene();
    this.overlay = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = false;
    this.overlay.matrixWorldAutoUpdate = false;

    this.items = [null];
    this.priorities = [0];
    this.proxies = [];
  }

  /** Returns the ID shared by all the proxies of one item. */
  register(item, priority = 0) {
    this.priorities.push(priority);
    return this.items.push(item) - 1;
  }

  addMesh(id, source, { overlay = false } = {}) {
    const material = new THREE.ShaderMaterial({
      uniforms: { uId: { value: encodeId(id) } },
      vertexShader: meshVertex,
      fragmentShader: meshFragment,
      side: source.material.side
    });
    let proxy;
    if (source.isSkinnedMesh) {
      proxy = new THREE.SkinnedMesh(source.geometry, material);
      proxy.bind(source.skeleton, source.bindMatrix);
    } else {
      proxy = new THREE.Mesh(source.geometry, material);
    }
    return this.#add(proxy, source, overlay);
  }

  /** positions: flat array of segment endpoints in the source's local space. */
  addLines(id, source, positions, { width = 8, overlay = true } = {}) {
    const geometry = new LineSegmentsGeometry().setPositions(positions);
    const material = new LineMaterial({ linewidth: width });
    const [r, g, b] = encodeId(id).toArray();
    material.color.setRGB(r, g, b);
    return this.#add(new LineSegments2(geometry, material), source, overlay);
  }

  addPoint(id, source, { size = 20, overlay = true } = {}) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
    const material = new THREE.ShaderMaterial({
      uniforms: { uId: { value: encodeId(id) }, uSize: { value: size } },
      vertexShader: pointVertex,
      fragmentShader: pointFragment
    });
    return this.#add(new THREE.Points(geometry, material), source, overlay);
  }

  #add(proxy, source, overlay) {
    proxy.matrixAutoUpdate = false;
    proxy.frustumCulled = false;
    (overlay ? this.overlay : this.scene).add(proxy);
    this.proxies.push({ proxy, source });
    return proxy;
  }

  setSize(width, height) {
    this.target.setSize(width, height);
  }

  /** Draws the ID buffer. Scene matrices must be up to date. */
  render() {
    const { renderer, camera } = this;

    for (const { proxy, source } of this.proxies) {
      proxy.visible = isVisible(source);
      proxy.matrixWorld.copy(source.matrixWorld);
      if (proxy.isSkinnedMesh) proxy.bindMatrixInverse.copy(source.bindMatrixInverse);
    }

    const previousTarget = renderer.getRenderTarget();
    const previousAutoClear = renderer.autoClear;
    const previousColor = renderer.getClearColor(new THREE.Color());
    const previousAlpha = renderer.getClearAlpha();

    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = false;
    renderer.clear();
    renderer.render(this.scene, camera);
    renderer.clearDepth();
    renderer.render(this.overlay, camera);

    renderer.setRenderTarget(previousTarget);
    renderer.setClearColor(previousColor, previousAlpha);
    renderer.autoClear = previousAutoClear;
  }

  /**
   * x, y: CSS pixels from the top-left of the canvas.
   * Picks the highest priority item within tolerance, then the nearest to the cursor.
   */
  async pick(x, y) {
    this.render();

    const { width, height } = this.target;
    const cx = Math.floor(x);
    const cy = height - 1 - Math.floor(y);
    const t = Math.round(this.tolerance);
    const x0 = Math.max(cx - t, 0), x1 = Math.min(cx + t, width - 1);
    const y0 = Math.max(cy - t, 0), y1 = Math.min(cy + t, height - 1);
    if (x1 < x0 || y1 < y0) return null;

    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const pixels = new Uint8Array(w * h * 4);
    await this.renderer.readRenderTargetPixelsAsync(this.target, x0, y0, w, h, pixels);

    let best = 0, bestPriority = -Infinity, bestDistance = Infinity;
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const o = (j * w + i) * 4;
        const id = pixels[o] | (pixels[o + 1] << 8) | (pixels[o + 2] << 16);
        if (!id) continue;
        const distance = Math.hypot(x0 + i - cx, y0 + j - cy);
        if (distance > t) continue;
        const priority = this.priorities[id];
        if (priority > bestPriority || (priority === bestPriority && distance < bestDistance)) {
          best = id;
          bestPriority = priority;
          bestDistance = distance;
        }
      }
    }
    return this.items[best];
  }

  dispose() {
    for (const { proxy } of this.proxies) {
      proxy.material.dispose();
      if (proxy.isLineSegments2 || proxy.isPoints) proxy.geometry.dispose();
    }
    this.target.dispose();
  }
}

