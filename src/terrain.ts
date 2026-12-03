import * as T from 'three'

const textureStride = 8
const groundSize = 400

function hash(x: number, z: number, seed = 0) {
  const n = Math.sin(x * 127.1 + z * 311.7 + seed * 74.7) * 43758.5453
  return n - Math.floor(n)
}

function meadow() {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const greens = ['#899966', '#8e9e6a', '#8b9b66', '#8c9c69', '#90a16b']
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      ctx.fillStyle = greens[Math.floor(hash(x, z) * greens.length)]
      ctx.fillRect(x, z, 1, 1)
    }
  }
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.magFilter = T.NearestFilter
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.repeat.setScalar(groundSize / textureStride)
  map.anisotropy = 4
  const mesh = new T.Mesh(
    new T.PlaneGeometry(groundSize, groundSize),
    new T.MeshLambertMaterial({ map })
  )
  mesh.rotation.x = -Math.PI / 2
  return mesh
}

function addTufts(scene: T.Scene) {
  const tufts: [number, number, number][] = []
  for (let z = -44; z <= 28; z++) {
    for (let x = -44; x <= 44; x++) {
      if (hash(x, z, 3) > 0.028) continue
      const px = x + hash(x, z, 4)
      const pz = z + hash(x, z, 5)
      tufts.push([px, pz, 0.08 + hash(x, z, 6) * 0.13])
    }
  }
  const mesh = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshLambertMaterial(), tufts.length * 3)
  const matrix = new T.Matrix4()
  const color = new T.Color()
  const blades = [
    [-0.06, 0.02, 0.66, '#728a4b'],
    [0, 0, 1, '#7b9252'],
    [0.07, -0.03, 0.55, '#9ca668']
  ] as const
  let index = 0
  for (const [x, z, height] of tufts) {
    for (const [dx, dz, scale, hex] of blades) {
      const h = height * scale
      mesh.setMatrixAt(index, matrix.makeScale(0.038, h, 0.038).setPosition(x + dx, h / 2, z + dz))
      mesh.setColorAt(index++, color.set(hex))
    }
  }
  scene.add(mesh)
}

export function terrain(scene: T.Scene) {
  const floor = meadow()
  scene.add(floor)
  addTufts(scene)
  // Follow the player in whole texture repeats so the ground stays underfoot without sliding.
  return (x: number, z: number) => {
    floor.position.x = Math.round(x / textureStride) * textureStride
    floor.position.z = Math.round(z / textureStride) * textureStride
  }
}
