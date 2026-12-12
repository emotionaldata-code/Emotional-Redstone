import * as T from 'three'
import { display, readBus } from './bus'
import { blockParts, type Part } from './assets'
import type { WireRoutes } from './routing'
import type { Snapshot } from './session'
import {
  footprint, sizeOf, localPins, pinPosition,
  type Block, type Catalogue, type Pin, type Vec
} from './world'

export const cube = new T.BoxGeometry()
export const diamond = new T.OctahedronGeometry(0.5)
const material = new T.MeshLambertMaterial()
const transform = new T.Object3D()
const tint = new T.Color()
const vertical = new T.Vector3(0, 1, 0)
export const vector = (point: Vec) => new T.Vector3(...point)
export const vec = (point: T.Vector3): Vec => [point.x, point.y, point.z]
export const wireColor = (value: number) => value ? '#ff7750' : '#75453f'
export const pinColor = (contact: Pin, value: number) => contact.output
  ? (value ? '#ffa25d' : '#bd7845')
  : (value ? '#c1f5e1' : '#629e92')

type Paint = { flash?: boolean; mesh: T.InstancedMesh; index: number; color: () => string }
type Instance = {
  matrix: T.Matrix4; color: () => string; net?: number[]; flash?: boolean
  moved?: { id: string; matrix: () => T.Matrix4 }
}

export function segmentMatrix(a: Vec, b: Vec, width: number): T.Matrix4 {
  const start = vector(a)
  const delta = vector(b).sub(start)
  const length = delta.length()
  transform.position.copy(start).addScaledVector(delta, 0.5)
  transform.scale.set(width, length, width)
  transform.quaternion.setFromUnitVectors(vertical, delta.normalize())
  transform.updateMatrix()
  return transform.matrix.clone()
}

export function shapeMatrix(p: Part, base: T.Matrix4): T.Matrix4 {
  transform.position.set(p.x, p.y, p.z)
  transform.scale.set(p.w, p.h, p.d)
  transform.rotation.set(0, 0, p.tilt ?? 0)
  transform.updateMatrix()
  return transform.matrix.clone().premultiply(base)
}
export const blockMatrix = (block: Block, pos = block.pos) =>
  new T.Matrix4().makeRotationY(-block.rotation * Math.PI / 2).setPosition(...pos)

const geometryMatrix = (p: Vec, scale: Vec, rotation = 0) =>
  new T.Matrix4().makeRotationY(rotation).scale(vector(scale)).setPosition(...p)

export function contactShapes(block: Block, contact: Pin) {
  const [x, y, z] = contact.offset
  const base = blockMatrix(block)
  const center = pinPosition(block, contact)
  const size = 1 + Math.log2(contact.width) * 0.1
  const collar = geometryMatrix([x - contact.dir[0] * 0.05, y - 0.09, z], [0.20, 0.072, 0.117 * size]).premultiply(base)
  const marker = contact.output
    ? geometryMatrix(center, [0.19, 0.18, 0.19])
    : geometryMatrix(center, [0.115, 0.10, 0.16], -block.rotation * Math.PI / 2)
  marker.scale(new T.Vector3(size,size,size))
  return [{ geometry: cube, matrix: collar }, { geometry: contact.output ? diamond : cube, matrix: marker }]
}

function nameplate(name: string) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const font = '600 38px Barlow, sans-serif'
  ctx.font = font
  canvas.width = Math.ceil(ctx.measureText(name).width) + 32
  canvas.height = 58
  ctx.fillStyle = '#222823'
  ctx.beginPath()
  ctx.roundRect(0, 0, canvas.width, canvas.height, 8)
  ctx.fill()
  ctx.font = font
  ctx.fillStyle = '#f2efdc'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(name, canvas.width / 2, canvas.height / 2)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  return new T.SpriteMaterial({ map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false })
}

export class Drawing {
  private meshes: T.InstancedMesh[] = []
  private labels = new T.Group()
  private nameplates = new Map<string, T.SpriteMaterial>()
  private pulses = new Map<Paint, number>()
  private handles = new Map<number, string>()
  private panels = new Map<number, (() => void)[]>()
  private screens: T.MeshBasicMaterial[] = []
  private byNet = new Map<number, Paint[]>()
  private levers = new Map<string, (() => void)[]>()

  constructor(private scene: T.Scene) { scene.add(this.labels) }

  scaleLabels(camera: T.Camera) {
    for (const label of this.labels.children) if (label instanceof T.Sprite) {
      const ratio = label.scale.x / label.scale.y
      const h = Math.min(0.94, Math.max(0.24, label.position.distanceTo(camera.position)*0.021), 3.25 / ratio)
      label.scale.set(ratio*h,h,1)
    }
  }

  rebuild(state: Snapshot, catalogue: Catalogue, routes: WireRoutes) {
    for (const mesh of this.meshes) {
      this.scene.remove(mesh)
      mesh.dispose()
    }
    this.meshes = []
    this.labels.clear()
    this.pulses.clear()
    this.handles.clear()
    this.panels.clear()
    for (const mat of this.screens) { mat.map?.dispose(); mat.dispose() }
    this.screens = []
    for (const material of this.nameplates.values()) {
      material.map?.dispose()
      material.dispose()
    }
    this.nameplates.clear()
    this.byNet.clear()
    this.levers.clear()
    const { layout, values, contacts, wires, levers } = state
    const batches = new Map<string, { geometry: T.BufferGeometry; instances: Instance[] }>()
    function add(pos: Vec, geometry: T.BufferGeometry, instance: Instance) {
      const chunk = pos.map(v => Math.floor(v / 8)).join(',') + '/' + geometry.id
      let batch = batches.get(chunk)
      if (!batch) {
        batch = { geometry, instances: [] }
        batches.set(chunk, batch)
      }
      batch.instances.push(instance)
    }
    const activeNet = (bus: number[]) => Number(bus.some(n => values[n]))
    for (const block of layout.blocks.values()) {
      const { id, kind } = block
      const pinId = kind === 'lamp' ? 'A' : 'Y'
      const net = contacts.get(id + ':' + pinId)
      if (state.path.length && kind === 'lever' && net?.length === 1) this.handles.set(net[0],id)
      const powered = () => kind === 'lever' && !state.path.length ? levers.get(id) === 1 : !!net && !!activeNet(net)
      const cells = footprint(block, catalogue)
      const chip = catalogue.get(kind)
      const title = chip?.name ?? (kind === 'splitter' ? (block.merge ? 'Unisci' : 'Dividi') + ' ' + block.parts!.reduce((a,b) => a+b) : block.name)
      if (title) {
        let material = this.nameplates.get(title)
        if (!material) {
          material = nameplate(title)
          this.nameplates.set(title, material)
        }
        const label = new T.Sprite(material)
        const first = cells[0]
        const last = cells[cells.length - 1]
        label.position.set((first[0] + last[0]) / 2, first[1] + 1.12, (first[2] + last[2]) / 2)
        const { width, height } = material.map!.image as HTMLCanvasElement
        const scale = Math.min(0.27 / height, 3.2 / width)
        label.scale.set(width * scale, height * scale, 1)
        label.renderOrder = 2
        this.labels.add(label)
      }
      const wide = net && net.length > 1
      if (wide || chip || kind === 'splitter') {
        const [w,,d] = sizeOf(block, catalogue)
        const panel = document.createElement('canvas')
        panel.width = wide ? 384 : 256 * w
        panel.height = wide ? 384 : Math.min(256 * d, 4096)
        const ctx = panel.getContext('2d')!
        const map = new T.CanvasTexture(panel)
        map.colorSpace = T.SRGBColorSpace
        const mat = new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false })
        this.screens.push(mat)
        const surface = new T.Mesh(cube, mat)
        surface.matrixAutoUpdate = false
        surface.matrix.copy(shapeMatrix({ x:(w-1)/2,y:wide?0.537:0.72,z:(d-1)/2,w:w-0.26,d:d-0.26,h:0.006,color:'' },blockMatrix(block)))
        this.labels.add(surface)
        const paint = () => {
          ctx.clearRect(0,0,panel.width,panel.height)
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          const mid = panel.width / 2
          if (wide) {
            const format = block.format ?? 'DEC'
            const str = display(readBus(net,values),net.length,format,block.signed)
            const rows = str.match(/.{1,16}/g)!
            ctx.fillStyle = kind === 'lever' ? '#ffc482' : '#8bffe3'
            ctx.font = 'bold 42px monospace'
            ctx.fillText(format+' · '+net.length+'b',mid,44)
            ctx.font = 'bold '+Math.min(114,Math.floor(260/rows.length))+'px monospace'
            rows.forEach((s,i) => ctx.fillText(s,mid,84+280*(i+0.5)/rows.length,364))
          } else {
            ctx.fillStyle = '#d7e3e1'
            ctx.font = 'bold 38px Barlow, sans-serif'
            ctx.fillText(title!,mid,panel.height/2,mid*1.05)
            ctx.fillStyle = '#ffb46f'
            ctx.fillText('▶',mid,panel.height/2+40)
            ctx.font = '600 19px Barlow, sans-serif'
            for (const p of localPins(block,catalogue)) {
              ctx.textAlign = p.output ? 'right' : 'left'
              ctx.fillStyle = p.output ? '#ffb46f' : '#9fe3d5'
              const y = (p.offset[2]+0.37) * panel.height/(d-0.26)
              ctx.fillText((p.name ?? p.id)+(p.width > 1 ? ' ['+p.width+']' : ''), p.output ? panel.width-4 : 4, y, mid*0.42)
            }
          }
          map.needsUpdate = true
        }
        paint()
        if (wide) for (const n of net) append(this.panels,n,paint)
      }
      for (const [index, cell] of cells.entries()) {
        const off = blockParts(block,catalogue,index)
        const on = kind === 'lever' || net !== undefined ? blockParts(block,catalogue,index,true) : off
        const base = blockMatrix(block, cell)
        off.forEach((part, i) => {
          const rest = shapeMatrix(part, base)
          const active = kind === 'lever' ? shapeMatrix(on[i], base) : rest
          const color = () => powered() ? on[i].color : part.color
          const matrix = () => powered() ? active : rest
          add(cell, cube, {
            matrix: matrix(), color, net: (kind !== 'lever' || !!state.path.length) && part.color !== on[i].color ? net : undefined,
            moved: kind === 'lever' && (part.tilt !== undefined || part.color !== on[i].color)
              ? { id, matrix } : undefined
          })
        })
      }
      for (const contact of localPins(block, catalogue)) {
        const net = contacts.get(id + ':' + contact.id)!
        for (const { geometry, matrix } of contactShapes(block, contact)) {
          add(pinPosition(block, contact), geometry, {
            matrix, net, color: () => pinColor(contact, activeNet(net))
          })
        }
      }
    }
    for (const wire of layout.wires.values()) {
      const points = routes.wire(wire)
      const net = wires.get(wire.id)!
      for (let index = 1; index < points.length; index++) {
        const a = points[index - 1]
        const b = points[index]
        add(a, cube, {
          matrix: segmentMatrix(a, b, 0.046 + 0.01 * Math.log2(net.length)),
          net, flash: net.length > 1, color: () => wireColor(activeNet(net))
        })
      }
    }
    for (const [id, point] of layout.junctions) {
      const net = contacts.get(id)!
      const position = routes.point(point)
      add(position, diamond, { matrix: geometryMatrix(position, [0.19, 0.19, 0.19]), net, color: () => wireColor(activeNet(net)) })
    }
    function append<K, V>(map: Map<K, V[]>, key: K, value: V) {
      let list = map.get(key)
      if (!list) {
        list = []
        map.set(key, list)
      }
      list.push(value)
    }
    for (const { geometry, instances } of batches.values()) {
      const mesh = new T.InstancedMesh(geometry, material, instances.length)
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      instances.forEach(({ matrix, color, net, moved, flash }, index) => {
        mesh.setMatrixAt(index, matrix)
        mesh.setColorAt(index, tint.set(color()))
        const item = { mesh, index, color, flash }
        if (net) for (const n of net) append(this.byNet, n, item)
        if (moved) append(this.levers, moved.id, () => {
          mesh.setMatrixAt(index, moved.matrix())
          mesh.instanceMatrix.addUpdateRange(index * 16, 16)
          mesh.instanceMatrix.needsUpdate = true
          this.paint(item)
        })
      })
      mesh.instanceColor?.setUsage(T.DynamicDrawUsage)
      mesh.computeBoundingSphere()
      if (mesh.boundingSphere) mesh.boundingSphere.radius += 0.42
      this.scene.add(mesh)
      this.meshes.push(mesh)
    }
  }

  expirePulses(now: number) {
    let changed = false
    for (const [item, until] of this.pulses) if (now >= until) {
      this.pulses.delete(item)
      this.paint(item)
      changed = true
    }
    return changed
  }

  private paint({ mesh, index, color }: Paint, pulse = false) {
    mesh.setColorAt(index, tint.set(pulse ? '#ffd3a1' : color()))
    const attr = mesh.instanceColor!
    attr.addUpdateRange(index * 3, 3)
    attr.needsUpdate = true
  }

  signals(nets: Iterable<number>, lever?: string) {
    const refresh = new Set<() => void>()
    const paints = new Set<Paint>()
    for (const net of nets) {
      const handle = this.handles.get(net)
      if (handle) this.levers.get(handle)?.forEach(move => move())
      this.byNet.get(net)?.forEach(item => paints.add(item))
      this.panels.get(net)?.forEach(fn => refresh.add(fn))
    }
    const until = performance.now() + 90
    for (const item of paints) {
      if (item.flash) this.pulses.set(item, until)
      this.paint(item, item.flash)
    }
    for (const fn of refresh) fn()
    if (lever) this.levers.get(lever)?.forEach(move => move())
  }
}

export const outlines = new T.EdgesGeometry(cube)

export function solidPreview(block: Block, catalogue: Catalogue, valid: boolean): T.Group {
  const group = new T.Group()
  const ink = valid ? 0xe5f2d5 : 0xff694c
  const line = new T.LineBasicMaterial({ color: ink, transparent: true, opacity: 0.9 })
  const body = new T.MeshBasicMaterial({ color: ink, transparent: true, opacity: 0.17, depthWrite: false })
  const cells = footprint(block, catalogue)
  for (const [index, pos] of cells.entries()) {
    const frame = new T.LineSegments(outlines, line)
    frame.scale.setScalar(0.984)
    frame.position.set(pos[0], pos[1] + 0.5, pos[2])
    group.add(frame)
    const base = blockMatrix(block, pos)
    for (const part of blockParts(block,catalogue,index)) {
      const mesh = new T.Mesh(cube, body)
      mesh.matrixAutoUpdate = false
      mesh.matrix.copy(shapeMatrix(part, base))
      group.add(mesh)
    }
  }
  for (const contact of localPins(block, catalogue)) {
    const mat = new T.MeshBasicMaterial({ color: pinColor(contact, 1), depthTest: false })
    const marker = contactShapes(block, contact)[1]
    const mesh = new T.Mesh(marker.geometry, mat)
    mesh.matrixAutoUpdate = false
    mesh.matrix.copy(marker.matrix)
    group.add(mesh)
  }
  return group
}

export function disposeOverlay(object: T.Object3D) {
  const materials = new Set<T.Material>()
  object.traverse(item => {
    if (item instanceof T.Mesh || item instanceof T.LineSegments) materials.add(item.material)
  })
  for (const mat of materials) mat.dispose()
}
