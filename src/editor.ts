import * as T from 'three'
import { terrain } from './terrain'
import { readBus } from './bus'
import { blockParts, partsFor } from './assets'
import {
  blockMatrix, cube, diamond, Drawing, disposeOverlay, outlines, segmentMatrix, shapeMatrix, solidPreview, vec, vector
} from './drawing'
import type { Snapshot } from './session'
import { WireRoutes } from './routing'
import {
  emptyLayout, endpointKey, footprint, key, localPins, occupancy, pin, pinPosition, plus, regionBounds,
  type Attachment, type Block, type ChipInfo, type Endpoint, type Kind, type Region, type Vec
} from './world'

export type Item = Kind | 'wire' | 'probe'
type CellTarget = { pos: Vec; adjacent: Vec; block: Block }
type ContactTarget = { end: Endpoint; pos: Vec; net: number[]; role: 'junction' | 'input' | 'output' | 'driver' }
type Network = { wires: string[]; pins: ContactTarget[]; driver: string; readers: number }
type WireTarget = { id: string; segment: number; pos: Vec; net: number[] }
type Segment = { id: string; segment: number; net: number[]; a: T.Vector3; b: T.Vector3 }
type Zone = { cells: CellTargetBox[]; contacts: ContactTarget[]; segments: Segment[] }
type CellTargetBox = { pos: Vec; block: Block; bounds: T.Box3; surfaces: T.Box3[] }
export type Aim = {
  cell?: CellTarget
  placement?: Vec
  contact?: ContactTarget
  wire?: WireTarget
  candidates: number
  candidate: number
  point?: Vec
  waypoint?: Vec
}
export type Draft = { from: Attachment; startHeight: number; bends: Vec[] }
export type Probe = { net: number[]; bit: bigint; driver: string; readers: number; branches: number }
export type Pose = { foot: Vec; yaw: number; pitch: number; flying: boolean; velocity: number }

const reach = 96
const eye = 1.62
const height = 1.71
const radius = 0.28
const ground = new T.Plane(new T.Vector3(0, 1, 0), 0)
const center = new T.Vector2()
const unitBox = new T.Box3(new T.Vector3(-0.5, -0.5, -0.5), new T.Vector3(0.5, 0.5, 0.5))
const snap = (n: number) => Math.round(n * 8) / 8
const zone = (n: number) => Math.floor(n / 8)
const networkSignature = (net: number[] | undefined, aim: Aim | undefined) =>
  net === undefined ? [aim?.contact?.end, aim?.wire?.id, aim?.cell?.pos] : [net]

export class Editor {
  readonly scene = new T.Scene()
  readonly camera = new T.PerspectiveCamera(63, 1, 0.04, 180)
  readonly renderer: T.WebGLRenderer
  readonly catalogue = new Map<string, ChipInfo>()
  readonly keys = new Set<string>()
  state?: Snapshot
  aim?: Aim
  item: Item | undefined = 'wire'
  format: import('./bus').Format = 'DEC'
  signed = false
  width = 1
  parts = [4,4]
  merge = false
  rotation = 0
  draft?: Draft
  pinned?: Endpoint | { wire: string }
  hasPorts = false
  free = false
  layer = 0
  chipSelection?: { first?: Vec; last?: Vec }
  pose: Pose = this.spawn()

  onFrame?: (ms: number) => void
  onAim: () => void = () => {}
  private drawing: Drawing
  private moveGround: (x: number, z: number) => void
  private cells = occupancy([], this.catalogue)
  private routes = new WireRoutes(emptyLayout(), this.catalogue)
  private zones = new Map<string, Zone>()
  private byNet = new Map<string, Network>()
  private ray = new T.Raycaster()
  private overlay = new T.Group()
  private hover = new T.Group()
  private ghost = ''
  private selection = ''
  private wireIndex = 0
  private candidateKey = ''
  private dirty = true
  private jump = false
  private lastJump = -Infinity
  private floor = true

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.scene.background = new T.Color(0xa6c9d0)
    this.scene.fog = new T.Fog(0xa6c9d0, 25, 115)
    this.scene.add(new T.HemisphereLight(0xfff9e9, 0x798479, 1.83))
    const sun = new T.DirectionalLight(0xfff0cc, 1.66)
    sun.position.set(-8, 15, 7)
    this.scene.add(sun, this.overlay, this.hover)
    this.moveGround = terrain(this.scene)
    this.camera.rotation.order = 'YXZ'
    this.syncCamera()
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = canvas
      if (!w || !h) return
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 3840 / Math.max(w, h),
        Math.sqrt(3840 * 2160 / (w * h))))
      this.renderer.setSize(w, h, false)
      this.camera.aspect = w / h
      this.camera.updateProjectionMatrix()
      this.invalidate()
    }
    new ResizeObserver(resize).observe(canvas)
    window.addEventListener('resize', resize)
    this.drawing = new Drawing(this.scene)
    resize()
    let last = performance.now()
    this.renderer.setAnimationLoop(now => {
      const dt = Math.min(0.055, Math.max(0, (now - last) / 1000))
      this.onFrame?.(Math.max(0, now - last))
      last = now
      if (this.locked) this.move(dt)
      if (!this.drawing.expirePulses(now) && !this.dirty) return
      this.refreshAim()
      this.drawing.scaleLabels(this.camera)
      this.renderer.render(this.scene, this.camera)
      this.dirty = false
    })
  }

  get locked() { return document.pointerLockElement === this.canvas }

  spawn(): Pose {
    return { foot: [0, 0, 6], yaw: 0, pitch: -0.22, flying: false, velocity: 0 }
  }

  syncCamera() {
    const { foot, yaw, pitch } = this.pose
    this.moveGround(foot[0], foot[2])
    this.camera.position.set(foot[0], foot[1] + eye, foot[2])
    this.camera.rotation.set(pitch, yaw, 0)
    this.camera.updateMatrixWorld()
    this.canvas.dataset.pose = [...foot, yaw, pitch, Number(this.pose.flying)].join(',')
    this.invalidate()
  }

  look(dx: number, dy: number) {
    this.pose.yaw -= dx * 0.0025
    this.pose.pitch = T.MathUtils.clamp(this.pose.pitch - dy * 0.0025, -1.54, 1.54)
    this.syncCamera()
  }

  clearInput() {
    this.keys.clear()
    this.jump = false
    this.lastJump = -Infinity
  }

  requestJump(time: number) {
    if (time - this.lastJump <= 300) {
      this.lastJump = -Infinity
      this.jump = false
      this.pose.flying = !this.pose.flying
      this.pose.velocity = 0
      this.syncCamera()
    } else {
      this.lastJump = time
      this.jump = !this.pose.flying
    }
  }
  invalidate() { this.dirty = true }

  private blocked([x, y, z]: Vec) {
    if (y < 0) return true
    if (this.cells.size === 0) return false
    for (let a = Math.round(x - radius); a <= Math.round(x + radius); a++) {
      for (let b = Math.floor(y); b <= Math.floor(y + height - 0.001); b++) {
        for (let c = Math.round(z - radius); c <= Math.round(z + radius); c++) {
          if (this.cells.has(key([a, b, c]))) return true
        }
      }
    }
    return false
  }

  private move(dt: number) {
    const axis = (a: string, b: string) => Number(this.keys.has(a)) - Number(this.keys.has(b))
    const forward = axis('KeyW', 'KeyS')
    const right = axis('KeyD', 'KeyA')
    const { foot, yaw, flying } = this.pose
    const speed = flying ? 6.6 : 4.2
    const diagonal = forward && right ? Math.SQRT1_2 : 1
    const x = (right * Math.cos(yaw) - forward * Math.sin(yaw)) * speed * diagonal
    const z = (-right * Math.sin(yaw) - forward * Math.cos(yaw)) * speed * diagonal
    if (flying) {
      this.pose.velocity = (Number(this.keys.has('Space')) -
        Number(this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'))) * speed
    } else {
      if (this.jump && this.floor) this.pose.velocity = 6.2
      this.pose.velocity = this.floor && this.pose.velocity <= 0 ? 0 : this.pose.velocity - 17 * dt
    }
    this.jump = false
    let moved = false
    const delta: Vec = [x * dt, this.pose.velocity * dt, z * dt]
    const substeps = Math.ceil(Math.max(...delta.map(Math.abs)) / 0.2)
    for (let step = 0; step < substeps; step++) {
      for (const index of [0, 2, 1]) {
        const part = delta[index] / substeps
        if (!part || (index === 1 && !this.pose.velocity)) continue
        const base = foot[index]
        foot[index] = base + part
        if (this.blocked(foot)) {
          let low = 0
          let high = 1
          for (let n = 0; n < 7; n++) {
            const mid = (low + high) / 2
            foot[index] = base + part * mid
            if (this.blocked(foot)) high = mid
            else low = mid
          }
          foot[index] = base + part * low
          if (index === 1) this.pose.velocity = 0
        }
        moved ||= Math.abs(foot[index] - base) > 0.00001
      }
    }
    this.floor = this.blocked([foot[0], foot[1] - 0.015, foot[2]])
    if (moved) this.syncCamera()
  }

  playerIntersects(cells: Vec[]) {
    const [x, y, z] = this.pose.foot
    return cells.some(([a, b, c]) => Math.abs(x - a) < 0.5 + radius &&
      Math.abs(z - c) < 0.5 + radius && y < b + 1 && y + height > b)
  }

  valid(block: Block, ignore?: string) {
    const cells = footprint(block, this.catalogue)
    if (this.playerIntersects(cells)) return false
    return cells.every(pos => {
      const occupied = this.cells.get(key(pos))
      return pos[1] >= 0 && (!occupied || occupied.id === ignore)
    })
  }

  get placeableItem() {
    if (!this.state?.path.length && this.item !== 'wire' && this.item !== 'probe') return this.item
  }

  placement(aim = this.aim): Block | undefined {
    const kind = this.placeableItem
    if (!kind || !aim?.placement) return
    const options = this.item === 'splitter' ? { parts: this.parts, merge: this.merge }
      : this.item === 'lamp' || this.item === 'lever' ? { width: this.width, format: this.format, signed: this.signed } : {}
    return { ...options, id: '', kind, rotation: this.rotation, pos: aim.placement }
  }

  overview() {
    const cells = [...this.state!.layout.blocks.values()].flatMap(b => footprint(b, this.catalogue))
    if (!cells.length) return
    const box = new T.Box3().setFromPoints(cells.map(vector))
    const center = box.getCenter(new T.Vector3())
    const size = box.getSize(new T.Vector3())
    const distance = Math.max(5, (size.x + 4) / (this.camera.aspect * 0.81), size.z + 4)
    this.pose = { foot: [center.x, box.max.y + distance * 0.9, center.z + distance * 0.38],
      yaw: 0, pitch: -1.25, flying: true, velocity: 0 }
    this.syncCamera()
  }

  private stack: Pose[] = []
  setState(state: Snapshot) {
    const first = !this.state
    const depth = this.state?.path.length ?? 0
    if (!this.state) this.stack = []
    if (depth !== state.path.length) this.pinned = this.draft = this.chipSelection = undefined
    this.state = state
    this.catalogue.clear()
    for (const chip of [...state.catalogue, ...state.placedChips]) this.catalogue.set(chip.id, chip)
    this.cells = occupancy(state.layout.blocks.values(), this.catalogue)
    if (state.path.length > depth) {
      this.stack.push(this.pose)
      this.overview()
    } else if (state.path.length < depth) {
      this.pose = this.stack.pop() ?? this.spawn()
      this.syncCamera()
    } else if (first && this.pose.foot[1] === 0 && this.pose.foot[2] === 6 && this.cells.size > 12 && !this.locked) {
      this.overview()
    }
    this.routes = new WireRoutes(state.layout, this.catalogue)
    this.indexGeometry()
    this.drawing.rebuild(state, this.catalogue, this.routes)
    this.ghost = this.selection = ''
    this.invalidate()
  }

  apply(values: [number, number][], lever?: [string, number]) {
    if (!this.state) return
    if (lever) this.state.levers.set(...lever)
    const changed: number[] = []
    for (const [net, value] of values) {
      if (this.state.values[net] === value) continue
      this.state.values[net] = value
      changed.push(net)
    }
    this.drawing.signals(changed, lever?.[0])
    if (changed.length || lever) this.invalidate()
    this.onAim()
  }

  private indexGeometry() {
    this.hasPorts = false
    this.zones.clear()
    this.byNet.clear()
    const { layout, contacts, wires, drivers } = this.state!
    const getZone = (x: number, y: number, z: number) => {
      const id = key([x, y, z])
      let chunk = this.zones.get(id)
      if (!chunk) {
        chunk = { contacts: [], segments: [], cells: [] }
        this.zones.set(id, chunk)
      }
      return chunk
    }
    const add = (a: T.Vector3, b: T.Vector3, register: (chunk: Zone) => void) => {
      for (let x = zone(Math.min(a.x, b.x) - 0.16); x <= zone(Math.max(a.x, b.x) + 0.16); x++) {
        for (let y = zone(Math.min(a.y, b.y) - 0.16); y <= zone(Math.max(a.y, b.y) + 0.16); y++) {
          for (let z = zone(Math.min(a.z, b.z) - 0.16); z <= zone(Math.max(a.z, b.z) + 0.16); z++)
            register(getZone(x, y, z))
        }
      }
    }
    const network = (net: number[]) => {
      let group = this.byNet.get(net.join())
      if (!group) {
        group = { wires: [], pins: [], driver: 'nessuno', readers: 0 }
        this.byNet.set(net.join(), group)
      }
      return group
    }
    const topDriver = (net: number[]) => drivers.get(net[0])?.split('/')[0]
    const contact = (end: Endpoint, pos: Vec, output = false, block?: Block) => {
      const net = contacts.get(endpointKey(end))!
      const group = network(net)
      let role: ContactTarget['role'] = 'junction'
      if (end.type === 'pin' && block) {
        role = output ? 'output' : 'input'
        if (!output) group.readers++
        else if (topDriver(net) === block.id) {
          role = 'driver'
          group.driver = this.catalogue.get(block.kind)?.name ?? (block.kind === 'nand' ? 'NAND' : 'Leva')
        }
      }
      const target = { end, pos, net, role }
      const p = vector(pos)
      add(p, p, chunk => chunk.contacts.push(target))
      group.pins.push(target)
    }
    for (const block of layout.blocks.values()) {
      if (block.kind === 'lever' || block.kind === 'lamp') this.hasPorts = true
      // The hit surface follows the housing, while movement uses the whole voxel.
      const cells = footprint(block, this.catalogue)
      for (const [index, pos] of cells.entries()) {
        const base = blockMatrix(block, pos)
        const parts = blockParts(block, this.catalogue, index)
        if (block.kind === 'lever' && (block.width ?? 1) === 1) parts.push(...partsFor(block.kind, true))
        const surfaces = parts.map(p => unitBox.clone().applyMatrix4(shapeMatrix(p, base)))
        const bounds = surfaces.reduce((box, part) => box.union(part), new T.Box3())
        const shape = { pos, bounds, block, surfaces }
        add(bounds.min, bounds.max, chunk => chunk.cells.push(shape))
      }
      for (const p of localPins(block, this.catalogue)) contact(pin(block, p.id), pinPosition(block, p), p.output, block)
    }
    for (const [id, point] of layout.junctions) contact({ type: 'junction', id }, this.routes.point(point))
    for (const wire of layout.wires.values()) {
      const net = wires.get(wire.id)!
      const points = this.routes.wire(wire)
      network(net).wires.push(wire.id)
      for (let i = 1; i < points.length; i++) {
        const a = vector(points[i - 1])
        const b = vector(points[i])
        const segment = { id: wire.id, a, b, segment: i - 1, net }
        const slices = Math.max(1, Math.ceil(a.distanceTo(b) / 3))
        const registered = new Set<Zone>()
        for (let j = 0; j < slices; j++) {
          add(a.clone().lerp(b, j / slices), a.clone().lerp(b, (j + 1) / slices), chunk => registered.add(chunk))
        }
        for (const chunk of registered) chunk.segments.push(segment)
      }
    }
  }

  private nearRay(ray: T.Ray) {
    const a = ray.origin
    const b = ray.at(reach, new T.Vector3())
    const nearby: Zone[] = []
    for (let x = zone(Math.min(a.x, b.x)); x <= zone(Math.max(a.x, b.x)); x++) {
      for (let y = zone(Math.min(a.y, b.y)); y <= zone(Math.max(a.y, b.y)); y++) {
        for (let z = zone(Math.min(a.z, b.z)); z <= zone(Math.max(a.z, b.z)); z++) {
          const chunk = this.zones.get(key([x, y, z]))
          if (chunk) nearby.push(chunk)
        }
      }
    }
    return nearby
  }

  private cast(): Aim {
    this.ray.setFromCamera(center, this.camera)
    const ray = this.ray.ray
    const zones = this.nearRay(ray)
    const temp = new T.Vector3()
    const base = ray.intersectPlane(ground, new T.Vector3())
    const floorDistance = base ? ray.origin.distanceTo(base) : Infinity
    const limit = this.pose.flying ? reach : 9
    let distance = Math.min(limit, floorDistance)
    let cell: CellTarget | undefined
    let surface = base && floorDistance <= limit ? base : undefined
    for (const chunk of zones) {
      for (const shape of chunk.cells) {
        if (!ray.intersectsBox(shape.bounds)) continue
        for (const bounds of shape.surfaces) {
          const hit = ray.intersectBox(bounds, temp)
          if (!hit) continue
          const d = ray.origin.distanceTo(hit)
          if (d >= distance) continue
          distance = d
          surface = hit.clone()
          const side: Vec = [0, 0, 0]
          const near = [...hit].map((v, i) => Math.min(Math.abs(v - bounds.min.getComponent(i)),
            Math.abs(v - bounds.max.getComponent(i))))
          const axis = near.indexOf(Math.min(...near))
          side[axis] = Math.abs(hit.getComponent(axis) - bounds.min.getComponent(axis)) < 0.0001 ? -1 : 1
          cell = { block: shape.block, pos: shape.pos, adjacent: plus(shape.pos, side) }
        }
      }
    }
    let contact: ContactTarget | undefined
    let contactScore = Infinity
    for (const chunk of zones) {
      for (const candidate of chunk.contacts) {
        const p = vector(candidate.pos)
        const d = ray.direction.dot(p.sub(ray.origin))
        const offset = ray.distanceSqToPoint(vector(candidate.pos))
        const tolerance = candidate.end.type === 'junction' ? 0.118 : 0.12
        if (d < 0 || d > distance + 0.11 || offset > tolerance ** 2) continue
        const score = offset + d * 0.0024
        if (score < contactScore) {
          contact = candidate
          contactScore = score
        }
      }
    }
    const possible = new Map<string, WireTarget & { score: number }>()
    const onRay = new T.Vector3()
    const onWire = new T.Vector3()
    for (const chunk of zones) {
      for (const segment of chunk.segments) {
        const offset = ray.distanceSqToSegment(segment.a, segment.b, onRay, onWire)
        const d = ray.origin.distanceTo(onRay)
        if (d > distance + 0.075 || offset > 0.125 ** 2) continue
        const score = offset + d * 0.0024
        if ((possible.get(segment.id)?.score ?? Infinity) > score)
          possible.set(segment.id, { id: segment.id, net: segment.net, pos: vec(onWire), segment: segment.segment, score })
      }
    }
    const list = [...possible.values()].sort((a, b) => a.score - b.score || a.id.localeCompare(b.id))
    const signature = list.map(w => w.id).sort().join(',')
    if (this.candidateKey !== signature) {
      this.candidateKey = signature
      this.wireIndex = 0
    }
    const wire = list[this.wireIndex % list.length]
    if (contact && wire && this.wireIndex) contact = undefined

    let placement = cell?.adjacent ?? (surface && vec(surface).map(Math.round) as Vec | undefined)
    if (this.free && (this.chipSelection || this.placeableItem)) {
      const point = ray.intersectPlane(new T.Plane(ground.normal, -this.layer), temp)
      placement = point && ray.origin.distanceTo(point) <= limit ? [Math.round(point.x), this.layer, Math.round(point.z)] : undefined
    }
    if (placement && placement[1] < 0) placement = undefined
    let waypoint: Vec | undefined
    if (this.draft && !contact && !wire) {
      // Only snap X and Z. The surface behind the cursor must not change the wire height.
      const level = this.draft.startHeight
      const t = (level - ray.origin.y) / ray.direction.y
      const point = ray.at(t > 0 ? Math.min(t, limit) : limit, temp)
      waypoint = this.routes.point([snap(point.x), level, snap(point.z)])
    }
    return {
      cell, placement, contact, wire, candidates: list.length, candidate: list.length ? this.wireIndex % list.length : 0,
      point: surface ? vec(surface) : undefined, waypoint
    }
  }

  cycle() {
    if (!this.aim || this.aim.candidates < 2) return
    this.wireIndex = (this.wireIndex + 1) % this.aim.candidates
    this.invalidate()
  }

  corner(aim = this.aim) {
    return this.free ? aim?.placement : aim?.cell?.pos ?? aim?.placement
  }

  chipRegion(aim = this.aim): Region | undefined {
    const selection = this.chipSelection
    if (!selection) return
    const corner = this.corner(aim)
    const first = selection.first ?? corner
    if (first) return regionBounds([first, selection.last ?? corner ?? first])
  }

  attachment(aim = this.aim): Attachment | undefined {
    if (aim?.contact) return aim.contact.end
    const wire = aim?.wire
    if (wire) return { type: 'tap', wire: wire.id, segment: wire.segment, pos: wire.pos }
  }

  private targetNet() {
    if (this.pinned && this.state) {
      const net = 'wire' in this.pinned ? this.state.wires.get(this.pinned.wire) :
        this.state.contacts.get(endpointKey(this.pinned))
      if (net !== undefined) return net
      this.pinned = undefined
    }
    return this.aim?.contact?.net ?? this.aim?.wire?.net
  }

  probe(): Probe | undefined {
    if (this.item !== 'probe' && !this.pinned) return
    const net = this.targetNet()
    if (net === undefined || !this.state) return
    const network = this.byNet.get(net.join())!
    return {
      net, bit: readBus(net, this.state.values),
      driver: network.driver, readers: network.readers, branches: network.wires.length
    }
  }

  private refreshAim() {
    this.aim = this.locked ? this.cast() : undefined
    const aim = this.aim
    this.canvas.dataset.target = aim?.placement?.join(',') ?? ''
    this.canvas.dataset.block = aim?.cell?.pos.join(',') ?? ''
    this.canvas.dataset.contact = aim?.contact ? endpointKey(aim.contact.end) : ''
    this.canvas.dataset.wire = aim?.wire?.id ?? ''
    this.canvas.dataset.candidates = String(aim?.candidates ?? 0)
    this.canvas.dataset.waypoint = aim?.waypoint?.join(',') ?? ''
    this.canvas.dataset.region = this.chipRegion()?.map(key).join(':') ?? ''
    this.preview()
    this.highlight()
    this.onAim()
  }

  refresh() {
    this.refreshAim()
    return this.aim
  }

  private clear(group: T.Group) {
    disposeOverlay(group)
    group.clear()
  }

  private bar(group: T.Group, a: Vec, b: Vec, width: number, material: T.Material) {
    if (key(a) === key(b)) return
    const part = new T.Mesh(cube, material)
    part.matrixAutoUpdate = false
    part.matrix.copy(segmentMatrix(a, b, width))
    part.renderOrder = 2
    group.add(part)
  }

  private preview() {
    const aim = this.aim
    if (this.chipSelection) {
      const region = this.chipRegion()
      const signature = JSON.stringify(['chip', region])
      if (this.ghost === signature) return
      this.ghost = signature
      this.clear(this.overlay)
      if (!region) return
      const [min, max] = region
      const box = new T.Mesh(cube, new T.MeshBasicMaterial({
        color: 0x80e5c4, transparent: true, opacity: 0.16, depthWrite: false
      }))
      box.position.set((min[0] + max[0]) / 2, (min[1] + max[1] + 1) / 2, (min[2] + max[2]) / 2)
      box.scale.set(max[0] - min[0] + 1, max[1] - min[1] + 1, max[2] - min[2] + 1)
      this.overlay.add(box)
      const ink = new T.MeshBasicMaterial({
        color: 0xa2f5da, depthTest: false, depthWrite: false, transparent: true, opacity: 0.9
      })
      const edges = outlines.getAttribute('position')
      const corner = (index: number) => vec(new T.Vector3().fromBufferAttribute(edges, index)
        .multiply(box.scale).add(box.position))
      for (let i = 0; i < edges.count; i += 2) this.bar(this.overlay, corner(i), corner(i + 1), 0.018, ink)
      return
    }
    const block = this.placement(aim)
    const valid = block ? this.valid(block) : false
    const attached = aim && this.attachment(aim)
    const target = attached?.type === 'tap' ? attached.pos : attached ?? aim?.waypoint
    const draft = this.item === 'wire' && aim ? this.draft : undefined
    const signature = JSON.stringify([block, valid, draft, draft && target])
    if (this.ghost === signature) return
    this.ghost = signature
    this.clear(this.overlay)
    if (block) this.overlay.add(solidPreview(block, this.catalogue, valid))
    if (draft && target) {
      try {
        const from = draft.from.type === 'tap' ? draft.from.pos : draft.from
        const points = this.routes.path(from, draft.bends, target)
        const material = new T.MeshBasicMaterial({ color: 0xffffce })
        for (let i = 1; i < points.length; i++) this.bar(this.overlay, points[i - 1], points[i], 0.036, material)
        if (aim?.waypoint) {
          const knot = new T.Mesh(diamond, material)
          knot.position.set(...aim.waypoint)
          knot.scale.setScalar(0.14)
          this.overlay.add(knot)
        }
        if (!this.overlay.children.length) material.dispose()
      } catch {
        this.draft = undefined
      }
    }
  }

  private highlight() {
    const state = this.state
    if (!state) return
    const aim = this.chipSelection ? undefined : this.aim
    const net = this.chipSelection ? undefined : this.targetNet()
    const picked = aim?.contact ?? aim?.wire
    const signature = JSON.stringify(networkSignature(net, aim))
    if (signature === this.selection) return
    this.selection = signature
    this.clear(this.hover)
    const network = net === undefined ? undefined : this.byNet.get(net.join())
    const ids = network?.wires ?? (aim?.wire && !aim.contact ? [aim.wire.id] : [])
    if (ids.length) {
      const material = new T.MeshBasicMaterial({ color: network ? 0x91ead2 : 0xffe6a3 })
      for (const id of ids) {
        const points = this.routes.wire(state.layout.wires.get(id)!)
        for (let i = 1; i < points.length; i++) this.bar(this.hover, points[i - 1], points[i], 0.075 + Math.log2(net?.length ?? 1)*0.01, material)
      }
    }
    const marks = network?.pins ?? (aim?.contact ? [aim.contact] : [])
    for (const { role, pos } of marks) {
      const color = role === 'driver' ? 0xffba70 : role === 'output' ? 0xe7dec8 : 0xb4ffff
      const mark = new T.Mesh(role === 'input' ? cube : diamond, new T.MeshBasicMaterial({ color, wireframe: true, depthTest: false }))
      mark.position.set(...pos)
      mark.scale.setScalar(network ? 0.235 : 0.215)
      mark.renderOrder = 3
      this.hover.add(mark)
    }
    if (aim?.cell && !picked) {
      const edge = new T.LineSegments(outlines, new T.LineBasicMaterial({ color: 0xe9e5c7, transparent: true, opacity: 0.72 }))
      const [x, y, z] = aim.cell.pos
      edge.position.set(x, y + 0.5, z)
      edge.scale.setScalar(0.98)
      this.hover.add(edge)
    }
  }

  screen(point: Vec) {
    const p = vector(point).project(this.camera)
    return { x: 50 + p.x * 50, y: 50 - p.y * 50 }
  }
}
