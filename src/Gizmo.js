import * as THREE from 'three'

const AXES = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1)
}

const COLORS = { x: 0xff3653, y: 0x8adb00, z: 0x2c8fff, yz: 0xff3653, xz: 0x8adb00, xy: 0x2c8fff, xyz: 0xdddddd, view: 0xdddddd, free: 0xdddddd }
const VIEW_RADIUS = 1.25

const PLANES = { yz: 'x', xz: 'y', xy: 'z' }
const UP = new THREE.Vector3(0, 1, 0)
const FORWARD = new THREE.Vector3(0, 0, 1)
const hidden = new THREE.MeshBasicMaterial({ visible: false })

function createHandles() {
  const geometry = {
    shaft: new THREE.CylinderGeometry(0.015, 0.015, 1, 8).translate(0, 0.5, 0),
    cone: new THREE.ConeGeometry(0.07, 0.22, 16),
    box: new THREE.BoxGeometry(0.13, 0.13, 0.13),
    center: new THREE.BoxGeometry(0.16, 0.16, 0.16),
    halfRing: new THREE.TorusGeometry(1, 0.015, 8, 64, Math.PI),
    fullRing: new THREE.TorusGeometry(1, 0.015, 8, 128),
    disc: new THREE.CircleGeometry(0.9, 64),
    axisHit: new THREE.CylinderGeometry(0.13, 0.13, 0.95, 8).translate(0, 0.65, 0),
    centerHit: new THREE.BoxGeometry(0.28, 0.28, 0.28),
    ringHit: new THREE.TorusGeometry(1, 0.1, 8, 32, Math.PI),
    viewHit: new THREE.TorusGeometry(1, 0.065, 8, 64),
    freeHit: new THREE.SphereGeometry(0.9, 24, 16)
  }

  const root = new THREE.Group()
  const materials = Object.fromEntries(Object.entries(COLORS).map(([name, color]) => [
    name,
    new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true })
  ]))
  materials.free.opacity = 0.12

  const createHandle = (name, shapes, hit) => {
    const handle = new THREE.Group()
    const meshes = shapes.map(shape => {
      const mesh = new THREE.Mesh(shape, materials[name])
      mesh.renderOrder = 999
      mesh.raycast = () => {}
      handle.add(mesh)
      return mesh
    })
    const picker = new THREE.Mesh(hit, hidden)
    picker.userData.axis = name
    handle.add(picker)
    return { name, handle, picker, meshes, facing: true }
  }

  const stretch = (item, factor) => {
    const [line, tip] = item.meshes
    line.scale.y = item.tipAt * factor - 0.06
    tip.position.y = item.tipAt * factor
  }

  const createAxes = (tip, tipAt) => Object.entries(AXES).map(([name, axis]) => {
    const item = createHandle(name, [geometry.shaft, tip], geometry.axisHit)
    item.handle.quaternion.setFromUnitVectors(UP, axis)
    item.tipAt = tipAt
    stretch(item, 1)
    return item
  })

  const createPlanes = () => Object.entries(PLANES).map(([name, normal]) => {
    const create = (key, size) => {
      geometry[key] ??= new THREE.BoxGeometry(...Object.keys(AXES).map(axis => axis === normal ? 0.01 : size))
      return geometry[key]
    }
    const item = createHandle(name, [create(name, 0.22)], create(name + 'Hit', 0.28))
    item.origin = new THREE.Vector3(...Object.keys(AXES).map(axis => axis === normal ? 0 : 0.4))
    item.handle.position.copy(item.origin)
    item.normal = normal
    return item
  })

  const createCenter = () => {
    const item = createHandle('xyz', [geometry.center], geometry.centerHit)
    item.meshes[0].renderOrder = 1000
    return item
  }

  const createRings = () => {
    const rings = Object.entries(AXES).map(([name, axis]) => {
      const item = createHandle(name, [geometry.halfRing], geometry.ringHit)
      item.base = new THREE.Quaternion().setFromUnitVectors(FORWARD, axis)
      return item
    })
    const view = createHandle('view', [geometry.fullRing], geometry.viewHit)
    view.handle.scale.setScalar(VIEW_RADIUS)
    const free = createHandle('free', [geometry.disc], geometry.freeHit)
    free.meshes[0].visible = false
    return [...rings, view, free]
  }

  const sets = {
    translate: [...createAxes(geometry.cone, 1.02), ...createPlanes(), createCenter()],
    rotate: createRings(),
    scale: [...createAxes(geometry.box, 0.98), ...createPlanes(), createCenter()]
  }

  const groups = {}
  const pickers = {}
  for (const [mode, items] of Object.entries(sets)) {
    groups[mode] = new THREE.Group().add(...items.map(item => item.handle))
    pickers[mode] = items.map(item => item.picker)
    root.add(groups[mode])
  }

  const local = new THREE.Vector3()
  const inverse = new THREE.Quaternion()
  const spin = new THREE.Quaternion()

  const setMode = mode => {
    for (const [name, group] of Object.entries(groups)) group.visible = name === mode
  }

  const face = view => {
    for (const { handle, base } of sets.rotate) {
      if (!base) {
        handle.quaternion.setFromUnitVectors(FORWARD, view)
        continue
      }
      local.copy(view).applyQuaternion(inverse.copy(base).invert())
      spin.setFromAxisAngle(FORWARD, Math.atan2(local.y, local.x) - Math.PI / 2)
      handle.quaternion.copy(base).multiply(spin)
    }
    for (const mode of ['translate', 'scale']) {
      for (const item of sets[mode]) {
        if (item.normal) item.facing = Math.abs(view[item.normal]) > 0.15
        else if (item.name.length === 1) item.facing = Math.abs(view[item.name]) < 0.99
      }
    }
  }

  const apply = (mode, active, factor) => {
    for (const item of sets[mode]) {
      const { name, handle, meshes } = item
      const child = name.length === 1 && active?.includes(name)
      handle.visible = active ? name === active || (child && (active.length === 2 || mode === 'scale')) : item.facing

      if (item.base) meshes[0].geometry = name === active ? geometry.fullRing : geometry.halfRing
      if (name === 'free') meshes[0].visible = active === name
      if (item.tipAt) stretch(item, child && factor ? factor[name] : 1)
      if (item.origin) {
        handle.position.copy(item.origin)
        if (name === active && factor) handle.position.multiply(factor)
      }
    }
  }

  const highlight = active => {
    for (const [name, material] of Object.entries(materials)) {
      material.color.set(name === active ? 0xffd500 : COLORS[name])
    }
  }

  const dispose = () => {
    Object.values(geometry).forEach(item => item.dispose())
    Object.values(materials).forEach(item => item.dispose())
  }

  return { root, pickers, setMode, face, apply, highlight, dispose }
}

const FULL = Math.PI * 2
const SEGMENTS = 96

const overlay = (Material, options) => new Material({ depthTest: false, depthWrite: false, transparent: true, ...options })

const place = (object, order = 998) => {
  object.renderOrder = order
  object.frustumCulled = false
  return object
}

const createLine = (count, material) => {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
  return place(new THREE.Line(geometry, material))
}

const setPoint = (line, index, point) => {
  const attribute = line.geometry.attributes.position
  attribute.setXYZ(index, point.x, point.y, point.z)
  attribute.needsUpdate = true
}

function createHelpers() {
  const root = new THREE.Group()
  const origin = new THREE.Vector3()
  const end3 = new THREE.Vector3()
  const side = new THREE.Vector3()
  const basis = new THREE.Matrix4()

  const guides = Object.entries(AXES).map(([name, axis]) => {
    const line = createLine(2, overlay(THREE.LineBasicMaterial, { color: COLORS[name], opacity: 0.5 }))
    setPoint(line, 0, end3.copy(axis).multiplyScalar(-1000))
    setPoint(line, 1, end3.copy(axis).multiplyScalar(1000))
    line.userData.axis = name
    return line
  })

  const dashed = createLine(2, overlay(THREE.LineDashedMaterial, { color: 0xffffff }))
  const dotGeometry = new THREE.SphereGeometry(0.045, 16, 8)
  const dotMaterial = overlay(THREE.MeshBasicMaterial, { color: 0xffffff })
  const from = place(new THREE.Mesh(dotGeometry, dotMaterial), 1000)
  const to = place(new THREE.Mesh(dotGeometry, dotMaterial), 1000)
  const path = new THREE.Group().add(dashed, from, to)

  const fanGeometry = new THREE.BufferGeometry()
  fanGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEGMENTS + 2) * 3), 3))
  fanGeometry.setIndex(Array.from({ length: SEGMENTS }, (_, i) => [0, i + 1, i + 2]).flat())
  const fill = { color: 0xffd500, side: THREE.DoubleSide }
  const fan = place(new THREE.Mesh(fanGeometry, overlay(THREE.MeshBasicMaterial, { ...fill, opacity: 0.3 })), 997)
  const disk = place(new THREE.Mesh(new THREE.CircleGeometry(1, SEGMENTS), overlay(THREE.MeshBasicMaterial, { ...fill, opacity: 0.15 })), 996)
  const radii = createLine(3, overlay(THREE.LineBasicMaterial, { color: 0xffd500 }))
  setPoint(radii, 0, AXES.x)
  const dial = new THREE.Group().add(disk, fan, radii)

  root.add(...guides, path, dial)

  let radius = 1

  const end = () => {
    root.visible = false
  }

  const begin = (mode, name, pivot, orientation, state) => {
    origin.copy(pivot)
    root.visible = true
    path.visible = mode === 'translate'
    dial.visible = mode === 'rotate' && name !== 'free'

    for (const guide of guides) {
      guide.visible = name !== 'xyz' && name.length <= 2 && name.includes(guide.userData.axis)
      guide.position.copy(origin)
      guide.quaternion.copy(orientation)
    }

    if (dial.visible) {
      radius = name === 'view' ? VIEW_RADIUS : 1
      side.crossVectors(state.axis, state.from)
      dial.position.copy(origin)
      dial.quaternion.setFromRotationMatrix(basis.makeBasis(state.from, side, state.axis))
    }
  }

  const updatePath = (position, size) => {
    setPoint(dashed, 0, origin)
    setPoint(dashed, 1, position)
    dashed.computeLineDistances()
    const length = origin.distanceTo(position)
    const dash = size * 0.09
    const gap = size * 0.06
    const count = Math.max(1, Math.round((length + gap) / (dash + gap)))
    const fit = length / (count * dash + (count - 1) * gap) || 1
    dashed.material.dashSize = dash * fit
    dashed.material.gapSize = gap * fit
    from.position.copy(origin)
    to.position.copy(position)
    from.scale.setScalar(size)
    to.scale.setScalar(size)
  }

  const updateDial = (angle, size) => {
    const sweep = angle % FULL
    const attribute = fanGeometry.attributes.position
    for (let i = 0; i <= SEGMENTS; i++) {
      const step = sweep * i / SEGMENTS
      attribute.setXYZ(i + 1, Math.cos(step), Math.sin(step), 0)
    }
    attribute.needsUpdate = true
    setPoint(radii, 2, end3.set(Math.cos(sweep), Math.sin(sweep), 0))
    disk.visible = Math.abs(angle) >= FULL
    dial.scale.setScalar(size * radius)
  }

  const update = (state, position, size) => {
    if (path.visible) updatePath(position, size)
    if (dial.visible) updateDial(state.angle, size)
  }

  const dispose = () => root.traverse(object => {
    object.geometry?.dispose()
    object.material?.dispose()
  })

  end()

  return { root, begin, update, end, dispose }
}

const offset = new THREE.Vector3()

const quantize = (value, step) => step ? Math.round(value / step) * step : value

const forward = camera => camera.getWorldDirection(new THREE.Vector3()).negate()

function axisParameter(ray, origin, axis) {
  offset.subVectors(origin, ray.origin)
  const b = axis.dot(ray.direction)
  const denominator = 1 - b * b
  if (denominator < 1e-4) return null
  return (b * ray.direction.dot(offset) - axis.dot(offset)) / denominator
}

function axisDrag(ray, origin, axis) {
  const start = axisParameter(ray, origin, axis)
  if (start === null) return null
  return ray => {
    const current = axisParameter(ray, origin, axis)
    return current === null ? null : current - start
  }
}

function planeDrag(ray, origin, normal) {
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin)
  const start = ray.intersectPlane(plane, new THREE.Vector3())
  if (!start) return null
  const delta = new THREE.Vector3()
  return ray => ray.intersectPlane(plane, delta) && delta.sub(start)
}

function planeNormal({ name, orientation, camera }) {
  if (name === 'xyz') return forward(camera)
  const missing = Object.keys(AXES).find(axis => !name.includes(axis))
  return AXES[missing].clone().applyQuaternion(orientation)
}

function toScreen(position, camera, rect) {
  const projected = position.clone().project(camera)
  return new THREE.Vector2(projected.x * rect.width / 2, -projected.y * rect.height / 2)
}

function translateSolver(context) {
  const { ray, origin, axis, orientation, step } = context
  const delta = new THREE.Vector3()

  if (axis) {
    const drag = axisDrag(ray, origin, axis)
    return drag && (({ ray }) => {
      const amount = drag(ray)
      return amount === null ? null : delta.copy(axis).multiplyScalar(quantize(amount, step))
    })
  }

  const drag = planeDrag(ray, origin, planeNormal(context))
  const inverse = orientation.clone().invert()
  return drag && (({ ray }) => {
    const moved = drag(ray)
    if (!moved) return null
    delta.copy(moved)
    if (!step) return delta
    delta.applyQuaternion(inverse)
    delta.set(quantize(delta.x, step), quantize(delta.y, step), quantize(delta.z, step))
    return delta.applyQuaternion(orientation)
  })
}

function scaleSolver(context) {
  const { ray, origin, axis, orientation, size, name, step, state, x, y } = context
  const factor = new THREE.Vector3()
  const snapped = amount => 1 + quantize(amount, step) || step
  const done = () => (state.factor = factor)

  if (name === 'xyz') {
    return pointer => {
      factor.setScalar(snapped((pointer.x - x - pointer.y + y) / 120))
      return done()
    }
  }

  let measure = axis && axisDrag(ray, origin, axis)
  if (!axis) {
    const drag = planeDrag(ray, origin, planeNormal(context))
    const diagonal = new THREE.Vector3(...Object.keys(AXES).map(key => Number(name.includes(key))))
      .normalize()
      .applyQuaternion(orientation)
    measure = drag && (ray => drag(ray)?.dot(diagonal) ?? null)
  }

  return measure && (({ ray }) => {
    const amount = measure(ray)
    if (amount === null) return null
    factor.setScalar(1)
    for (const key of name) factor[key] = snapped(amount / size)
    return done()
  })
}

function freeSolver({ camera, rect, origin, size, x, y }) {
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1)
  const radius = toScreen(right.clone().multiplyScalar(size).add(origin), camera, rect)
    .distanceTo(toScreen(origin, camera, rect))
  const rotation = new THREE.Quaternion()
  const increment = new THREE.Quaternion()
  const axis = new THREE.Vector3()
  let lastX = x
  let lastY = y

  return pointer => {
    const dx = pointer.x - lastX
    const dy = pointer.y - lastY
    const length = Math.hypot(dx, dy)
    lastX = pointer.x
    lastY = pointer.y
    if (!length) return rotation
    axis.copy(up).multiplyScalar(dx).addScaledVector(right, dy).normalize()
    return rotation.premultiply(increment.setFromAxisAngle(axis, length / radius))
  }
}

function rotateSolver(context) {
  if (context.name === 'free') return freeSolver(context)

  const { ray, origin, size, camera, rect, step, state, view, x, y } = context
  const axis = context.axis ?? view
  const rotation = new THREE.Quaternion()
  const snap = THREE.MathUtils.degToRad(step)
  const turn = angle => rotation.setFromAxisAngle(axis, state.angle = quantize(angle, snap))
  state.axis = axis

  if (Math.abs(ray.direction.dot(axis)) < 0.25) {
    const toCamera = forward(camera)
    const tangent = new THREE.Vector3().crossVectors(axis, toCamera).setLength(size)
    const screen = toScreen(tangent.add(origin), camera, rect).sub(toScreen(origin, camera, rect))
    const lengthSq = screen.lengthSq()
    state.from = toCamera.projectOnPlane(axis).normalize()
    return pointer => turn(((pointer.x - x) * screen.x + (pointer.y - y) * screen.y) / lengthSq)
  }

  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(axis, origin)
  const point = new THREE.Vector3()
  if (!ray.intersectPlane(plane, point)) return null
  const last = point.clone().sub(origin)
  const next = new THREE.Vector3()
  const cross = new THREE.Vector3()
  let angle = 0
  state.from = last.clone().normalize()

  return ({ ray }) => {
    if (!ray.intersectPlane(plane, point)) return null
    next.subVectors(point, origin)
    angle += Math.atan2(cross.crossVectors(last, next).dot(axis), last.dot(next))
    last.copy(next)
    return turn(angle)
  }
}

const solvers = { translate: translateSolver, rotate: rotateSolver, scale: scaleSolver }

function createSolver(mode, context) {
  const axis = AXES[context.name]?.clone().applyQuaternion(context.orientation)
  return solvers[mode]({ ...context, axis })
}

const TURN = Math.PI * 2

function continuousEuler(quaternion, previous) {
  const base = new THREE.Euler().setFromQuaternion(quaternion, previous.order)
  const flipped = base.clone()
  for (const [index, letter] of [...previous.order].entries()) {
    const key = letter.toLowerCase()
    flipped[key] = index === 1 ? Math.PI - base[key] : base[key] + Math.PI
  }

  const [best] = [base, flipped].map(euler => {
    let distance = 0
    for (const key of ['x', 'y', 'z']) {
      euler[key] += Math.round((previous[key] - euler[key]) / TURN) * TURN
      distance += Math.abs(euler[key] - previous[key])
    }
    return { euler, distance }
  }).sort((a, b) => a.distance - b.distance)

  return best.euler
}

const snapshot = object => ({
  position: object.position.clone(),
  rotation: object.rotation.clone(),
  scale: object.scale.clone()
})

const restore = (object, state) => {
  object.position.copy(state.position)
  object.rotation.copy(state.rotation)
  object.scale.copy(state.scale)
}

const hasAncestor = (object, set) => {
  for (let parent = object.parent; parent; parent = parent.parent) {
    if (set.has(parent)) return true
  }
  return false
}

export class ObjectTarget {
  constructor(objects) {
    const list = [objects].flat()
    const set = new Set(list)
    this.active = list.at(-1)
    this.objects = list.filter(object => !hasAncestor(object, set))
    this.items = []
    this.pivot = new THREE.Vector3()
    this.rotation = new THREE.Quaternion()
    this.inverse = new THREE.Quaternion()
    this.temp = new THREE.Vector3()
    this.quaternion = new THREE.Quaternion()
  }

  getPivot(out) {
    out.set(0, 0, 0)
    for (const object of this.objects) out.add(object.getWorldPosition(this.temp))
    return out.divideScalar(this.objects.length)
  }

  getRotation(out) {
    return this.active.getWorldQuaternion(out)
  }

  begin() {
    this.getPivot(this.pivot)
    this.getRotation(this.rotation)
    this.inverse.copy(this.rotation).invert()
    this.items = this.objects.map(object => ({
      object,
      from: snapshot(object),
      position: object.getWorldPosition(new THREE.Vector3()),
      rotation: object.getWorldQuaternion(new THREE.Quaternion()),
      toLocal: object.parent ? object.parent.matrixWorld.clone().invert() : new THREE.Matrix4(),
      parentInverse: object.parent ? object.parent.getWorldQuaternion(new THREE.Quaternion()).invert() : new THREE.Quaternion()
    }))
  }

  translate(delta) {
    for (const { object, position, toLocal } of this.items) {
      object.position.copy(position).add(delta).applyMatrix4(toLocal)
    }
  }

  rotate(delta) {
    for (const { object, position, rotation, toLocal, parentInverse } of this.items) {
      object.position.copy(position).sub(this.pivot).applyQuaternion(delta).add(this.pivot).applyMatrix4(toLocal)
      this.quaternion.copy(parentInverse).multiply(delta).multiply(rotation)
      object.rotation.copy(continuousEuler(this.quaternion, object.rotation))
    }
  }

  scale(factor) {
    for (const { object, from, position, toLocal } of this.items) {
      object.scale.copy(from.scale).multiply(factor)
      object.position.copy(position)
        .sub(this.pivot)
        .applyQuaternion(this.inverse)
        .multiply(factor)
        .applyQuaternion(this.rotation)
        .add(this.pivot)
        .applyMatrix4(toLocal)
    }
  }

  cancel() {
    for (const { object, from } of this.items) restore(object, from)
  }
}

const LOW_PRIORITY = 'free'
const HIGH_PRIORITY = 'xyz'

export class Gizmo extends THREE.Object3D {
  constructor(camera, element, { size = 0.35, mode = 'translate', space = 'world' } = {}) {
    super()
    this.camera = camera
    this.element = element
    this.size = size
    this.space = space
    this.snap = false
    this.steps = { translate: 0.5, rotate: 15, scale: 0.1 }
    this.target = null
    this.drag = null
    this.visible = false
    this.dirty = true
    this.lastSize = size

    this.pivot = new THREE.Vector3()
    this.orientation = new THREE.Quaternion()
    this.view = new THREE.Vector3()
    this.localView = new THREE.Vector3()
    this.inverse = new THREE.Quaternion()
    this.cameraWorld = new THREE.Matrix4()
    this.cameraProjection = new THREE.Matrix4()
    this.raycaster = new THREE.Raycaster()
    this.pointer = new THREE.Vector2()

    this.handles = createHandles()
    this.helpers = createHelpers()
    this.add(this.handles.root, this.helpers.root)
    this.setMode(mode)

    this.events = {
      pointerdown: this.onDown.bind(this),
      pointermove: this.onMove.bind(this),
      pointerup: this.onUp.bind(this),
      pointercancel: this.onCancel.bind(this)
    }
    for (const [type, listener] of Object.entries(this.events)) {
      element.addEventListener(type, listener)
    }
    element.style.touchAction = 'none'
  }

  get dragging() {
    return this.drag !== null
  }

  setMode(mode) {
    this.cancel()
    this.mode = mode
    this.handles.setMode(mode)
    return this.#refresh()
  }

  setSpace(space) {
    this.cancel()
    this.space = space
    return this.#refresh()
  }

  attach(target) {
    this.cancel()
    this.target = target
    this.visible = true
    return this.#refresh()
  }

  detach() {
    this.cancel()
    this.target = null
    this.visible = false
    return this
  }

  updateMatrixWorld(force) {
    if (this.target) this.#sync()
    super.updateMatrixWorld(force)
  }

  #refresh() {
    this.dirty = true
    this.updateMatrixWorld()
    return this
  }

  #sync() {
    const { camera, pivot, orientation } = this
    const { position, quaternion, scale } = this.handles.root

    camera.updateMatrixWorld()
    this.target.getPivot(pivot)
    if (this.space === 'local' || this.mode === 'scale') this.target.getRotation(orientation)
    else orientation.identity()

    const unchanged = !this.dirty &&
      this.size === this.lastSize &&
      pivot.equals(position) &&
      orientation.equals(quaternion) &&
      camera.matrixWorld.equals(this.cameraWorld) &&
      camera.projectionMatrix.equals(this.cameraProjection)
    if (unchanged) return

    this.dirty = false
    this.lastSize = this.size
    this.cameraWorld.copy(camera.matrixWorld)
    this.cameraProjection.copy(camera.projectionMatrix)
    position.copy(pivot)
    quaternion.copy(orientation)

    if (camera.isOrthographicCamera) {
      camera.getWorldDirection(this.view).negate()
      scale.setScalar((camera.top - camera.bottom) / camera.zoom * this.size / 2)
    } else {
      this.view.setFromMatrixPosition(camera.matrixWorld).sub(position)
      const height = 2 * this.view.length() * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / camera.zoom
      scale.setScalar(height * this.size / 2)
      this.view.normalize()
    }

    this.handles.face(this.localView.copy(this.view).applyQuaternion(this.inverse.copy(quaternion).invert()))
    this.handles.apply(this.mode, this.drag?.name, this.drag?.state.factor)
    if (this.drag) this.helpers.update(this.drag.state, position, scale.x)
  }

  readPointer(event, rect) {
    this.pointer.set(
      (event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2
    )
    this.raycaster.setFromCamera(this.pointer, this.camera)
    return { ray: this.raycaster.ray, x: event.clientX, y: event.clientY }
  }

  pick() {
    const hits = this.raycaster
      .intersectObjects(this.handles.pickers[this.mode], false)
      .filter(hit => hit.object.parent.visible)
    const named = name => hit => hit.object.userData.axis === name
    const hit = hits.find(named(HIGH_PRIORITY)) ?? hits.find(item => !named(LOW_PRIORITY)(item)) ?? hits[0]
    return hit?.object.userData.axis
  }

  onDown(event) {
    if (this.drag) return this.cancel()
    if (!this.target || !event.isPrimary || event.button !== 0) return

    this.updateMatrixWorld()
    const rect = this.element.getBoundingClientRect()
    const pointer = this.readPointer(event, rect)
    const name = this.pick()
    if (!name) return

    const { position, quaternion, scale } = this.handles.root
    const origin = position.clone()
    const state = {}
    const solve = createSolver(this.mode, {
      ...pointer,
      name,
      state,
      rect,
      origin,
      orientation: quaternion.clone(),
      view: this.view.clone(),
      size: scale.x,
      camera: this.camera,
      step: this.snap ? this.steps[this.mode] : 0
    })
    if (!solve?.(pointer)) return

    this.drag = { id: event.pointerId, name, solve, state, rect }
    this.target.begin()
    this.helpers.begin(this.mode, name, origin, quaternion, state)
    this.handles.highlight(name)
    this.#refresh()
    this.element.setPointerCapture(event.pointerId)
    this.dispatchEvent({ type: 'start' })
  }

  onMove(event) {
    if (event.pointerId !== this.drag?.id) return
    const delta = this.drag.solve(this.readPointer(event, this.drag.rect))
    if (!delta) return

    this.target[this.mode](delta)
    this.#refresh()
    this.dispatchEvent({ type: 'change' })
  }

  onUp(event) {
    if (event.pointerId !== this.drag?.id) return
    this.finish()
    this.dispatchEvent({ type: 'end' })
  }

  onCancel(event) {
    if (event.pointerId === this.drag?.id) this.cancel()
  }

  cancel() {
    if (!this.drag) return
    this.target.cancel()
    this.finish()
    this.dispatchEvent({ type: 'cancel' })
  }

  finish() {
    this.drag = null
    this.helpers.end()
    this.handles.highlight(null)
    this.#refresh()
  }

  dispose() {
    this.detach()
    for (const [type, listener] of Object.entries(this.events)) {
      this.element.removeEventListener(type, listener)
    }
    this.handles.dispose()
    this.helpers.dispose()
    this.removeFromParent()
  }
}
