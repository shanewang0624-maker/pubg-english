/* ================================================================
 * prepare_glb.mjs —— 交付模型的几何校准 + 压缩
 *
 * 用法：
 *   node tools/prepare_glb.mjs            处理默认清单（枪 + 无人机 + 直升机 + 空投箱）
 *   node tools/prepare_glb.mjs gun        只处理枪
 *   node tools/prepare_glb.mjs drone      只处理无人机
 *   node tools/prepare_glb.mjs heli       只处理救援直升机
 *   node tools/prepare_glb.mjs airdrop    只处理空投箱
 *
 * 做三件事，然后统一过一遍 gltfpack -cc：
 *   1. 轴向校准：枪口/机头朝 -Z，+Y 朝上（Tripo 默认 +X 朝前，这里按实测最长轴判定）
 *   2. 尺寸归一：枪全长 0.95 m；无人机桨展 0.90 m
 *   3. 原点归位：枪 → 后握把中心（纵向 32%、偏下）；无人机 → 机身中心，
 *      并把 4 组旋翼按象限拆成独立节点 rotor_1~4，各自把原点挪到桨轴中心；
 *      直升机 → 机身底部中心 + 主旋翼拆成 rotor_1（原点在桨轴中心）；
 *      空投箱 → 箱体底部中心
 *
 * 注意：mummy.glb 不在这里处理（它已经是量化过的 Tripo 产物，二次压缩只会增加误差）。
 * ================================================================ */
import { NodeIO } from '@gltf-transform/core'
import { execFileSync } from 'node:child_process'
import { existsSync, statSync, renameSync, unlinkSync } from 'node:fs'
import { dirname, join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const ROOT = join(here, '..')

const GUN_LEN = 0.95          // 枪全长（米）
const GUN_GRIP_T = 0.32       // 握把在枪身上的相对位置（0 = 枪托尾端，1 = 枪口）
const GUN_GRIP_Y = 0.28       // 握把在枪身高度上的相对位置（0 = 最低点）
const DRONE_SPAN = 0.90       // 无人机桨展（米）
const DRONE_ROTOR_R = 0.30    // 旋翼判定半径，相对桨展
const HELI_LEN = 4.8          // 直升机机身全长（米）
const AIRDROP_LEN = 0.85      // 空投箱长边（米）

/* ---------------- 基础工具 ---------------- */

function bbox(arr) {
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < arr.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = arr[i + k]
      if (v < min[k]) min[k] = v
      if (v > max[k]) max[k] = v
    }
  }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] }
}

/* 绕 Y 轴旋转 90° 的整数倍（axis 索引 → 目标 Z 轴） */
function axisMatrix(fromAxis) {
  switch (fromAxis) {
    case 0: return { m: [0, 0, 1, 0, 1, 0, -1, 0, 0], label: 'X→Z' }   // +X → +Z
    case 2: return { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], label: 'Z→Z' }
    case 1: return { m: [1, 0, 0, 0, 0, 1, 0, -1, 0], label: 'Y→Z' }
    default: return { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], label: 'none' }
  }
}

function applyMat(arr, m, scale = 1, offset = [0, 0, 0]) {
  for (let i = 0; i < arr.length; i += 3) {
    const x = arr[i], y = arr[i + 1], z = arr[i + 2]
    arr[i] = (m[0] * x + m[1] * y + m[2] * z) * scale + offset[0]
    arr[i + 1] = (m[3] * x + m[4] * y + m[5] * z) * scale + offset[1]
    arr[i + 2] = (m[6] * x + m[7] * y + m[8] * z) * scale + offset[2]
  }
}

function applyMatNormals(arr, m) {
  for (let i = 0; i < arr.length; i += 3) {
    const x = arr[i], y = arr[i + 1], z = arr[i + 2]
    const nx = m[0] * x + m[1] * y + m[2] * z
    const ny = m[3] * x + m[4] * y + m[5] * z
    const nz = m[6] * x + m[7] * y + m[8] * z
    const l = Math.hypot(nx, ny, nz) || 1
    arr[i] = nx / l; arr[i + 1] = ny / l; arr[i + 2] = nz / l
  }
}

/* 找到「某一端」的横截面积，用来判断哪头是枪口（细）哪头是枪托（粗） */
function endArea(arr, along, endSign, frac = 0.12) {
  const b = bbox(arr)
  const mi = b.min[along], ma = b.max[along]
  const cut = endSign > 0 ? ma - (ma - mi) * frac : mi + (ma - mi) * frac
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, n = 0
  const o1 = (along + 1) % 3, o2 = (along + 2) % 3
  for (let i = 0; i < arr.length; i += 3) {
    const v = arr[i + along]
    if (endSign > 0 ? v < cut : v > cut) continue
    n++
    if (arr[i + o1] < x0) x0 = arr[i + o1]
    if (arr[i + o1] > x1) x1 = arr[i + o1]
    if (arr[i + o2] < y0) y0 = arr[i + o2]
    if (arr[i + o2] > y1) y1 = arr[i + o2]
  }
  if (!n) return Infinity
  return (x1 - x0) * (y1 - y0)
}

const io = new NodeIO()

async function withDoc(path, fn) {
  const doc = await io.read(path)
  const out = await fn(doc)
  return out
}

/* ---------------- 枪 ---------------- */

async function prepareGun(file) {
  console.log(`\n== 枪：${basename(file)}`)
  const doc = await io.read(file)
  const root = doc.getRoot()
  const buffer = root.listBuffers()[0]
  let total = 0

  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION')
      if (!pos) continue
      const arr = Float32Array.from(pos.getArray())
      const nor = prim.getAttribute('NORMAL')
      const nArr = nor ? Float32Array.from(nor.getArray()) : null

      const b0 = bbox(arr)
      const longest = b0.size.indexOf(Math.max(...b0.size))
      const { m, label } = axisMatrix(longest)
      applyMat(arr, m)
      if (nArr) applyMatNormals(nArr, m)

      /* 枪口在哪一端：横截面更细的一端 */
      const b1 = bbox(arr)
      const areaPlus = endArea(arr, 2, +1)
      const areaMinus = endArea(arr, 2, -1)
      const muzzleAtPlus = areaPlus < areaMinus
      console.log(`  最长轴 ${['X', 'Y', 'Z'][longest]} ${label}；截面 +Z=${areaPlus.toFixed(4)} -Z=${areaMinus.toFixed(4)} → 枪口在 ${muzzleAtPlus ? '+Z' : '-Z'}`)

      /* 枪口要朝 -Z：如果现在在 +Z，绕 Y 转 180° */
      if (muzzleAtPlus) {
        applyMat(arr, [-1, 0, 0, 0, 1, 0, 0, 0, -1])
        if (nArr) applyMatNormals(nArr, [-1, 0, 0, 0, 1, 0, 0, 0, -1])
        console.log('  绕 Y 转 180°，枪口改朝 -Z')
      }

      /* 归一化长度 */
      const b2 = bbox(arr)
      const s = GUN_LEN / (b2.size[2] || 1)
      applyMat(arr, [1, 0, 0, 0, 1, 0, 0, 0, 1], s, [0, 0, 0])
      const b3 = bbox(arr)

      /* 原点 → 后握把：z 从枪托端(-)往枪口方向推 32%，高度落在偏下 */
      /* 枪口朝 -Z，所以枪托端是 +Z；握把从枪托往枪口方向推 32% */
      const zRear = b3.max[2]
      const gz = zRear - (b3.max[2] - b3.min[2]) * GUN_GRIP_T
      const gy = b3.min[1] + (b3.max[1] - b3.min[1]) * GUN_GRIP_Y
      applyMat(arr, [1, 0, 0, 0, 1, 0, 0, 0, 1], 1, [-0, -gy, -gz])

      const b4 = bbox(arr)
      console.log(`  尺寸 ${(b4.size[0] * 100).toFixed(1)}×${(b4.size[1] * 100).toFixed(1)}×${(b4.size[2] * 100).toFixed(1)} cm（宽×高×长）`)
      console.log(`  原点已移到握把：模型范围 x[${b4.min[0].toFixed(2)}, ${b4.max[0].toFixed(2)}] y[${b4.min[1].toFixed(2)}, ${b4.max[1].toFixed(2)}] z[${b4.min[2].toFixed(2)}, ${b4.max[2].toFixed(2)}]`)

      pos.setArray(arr)
      if (nArr) nor.setArray(nArr)
      total += prim.getIndices() ? prim.getIndices().getCount() / 3 : 0
    }
  }
  await io.write(file, doc)
  console.log(`  三角面 ${Math.round(total)}`)
}

/* ---------------- 无人机 ---------------- */

function splitRotors(arr, idx, span) {
  /* 4 个桨轴中心：x/z 各取 ±(0.5 - 0.5*bladeR) 的位置 */
  const r = span * 0.36
  const hubs = [[-r, r], [r, r], [-r, -r], [r, -r]]
  const R = span * 0.26
  const R2 = R * R
  const groups = [[], [], [], []]
  const body = []
  for (let t = 0; t < idx.length; t += 3) {
    const i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2]
    const cx = (arr[i0 * 3] + arr[i1 * 3] + arr[i2 * 3]) / 3
    const cy = (arr[i0 * 3 + 1] + arr[i1 * 3 + 1] + arr[i2 * 3 + 1]) / 3
    const cz = (arr[i0 * 3 + 2] + arr[i1 * 3 + 2] + arr[i2 * 3 + 2]) / 3
    let best = -1, bestD = Infinity
    for (let k = 0; k < 4; k++) {
      const dx = cx - hubs[k][0], dz = cz - hubs[k][1]
      const d = dx * dx + dz * dz
      if (d < bestD) { bestD = d; best = k }
    }
    if (bestD <= R2) groups[best].push(i0, i1, i2)
    else body.push(i0, i1, i2)
  }
  return { groups, body, hubs }
}

async function prepareDrone(file) {
  console.log(`\n== 无人机：${basename(file)}`)
  const doc = await io.read(file)
  const root = doc.getRoot()
  const buffer = root.listBuffers()[0]
  const scene = root.listScenes()[0]

  const mesh = root.listMeshes()[0]
  const prim = mesh.listPrimitives()[0]
  const posAcc = prim.getAttribute('POSITION')
  const norAcc = prim.getAttribute('NORMAL')
  const uvAcc = prim.getAttribute('TEXCOORD_0')
  const idxAcc = prim.getIndices()
  const mat = prim.getMaterial()
  const buffer0 = posAcc.getBuffer() || buffer

  const arr = Float32Array.from(posAcc.getArray())
  const idx = Uint32Array.from(idxAcc.getArray())

  /* 1) 归中 + 缩放：让桨展（X 方向跨度）等于 0.90 m，机身中心落在原点 */
  const b0 = bbox(arr)
  const span0 = Math.max(b0.size[0], b0.size[2])
  const s = DRONE_SPAN / span0
  const cx = (b0.min[0] + b0.max[0]) / 2
  const cy = (b0.min[1] + b0.max[1]) / 2
  const cz = (b0.min[2] + b0.max[2]) / 2
  applyMat(arr, [1, 0, 0, 0, 1, 0, 0, 0, 1], s, [-cx * s, -cy * s, -cz * s])
  console.log(`  桨展 ${(span0 * 100).toFixed(1)} cm → ${(DRONE_SPAN * 100).toFixed(0)} cm（缩放 ${s.toFixed(4)}）`)

  /* 2) 拆旋翼 */
  const { groups, body, hubs } = splitRotors(arr, idx, DRONE_SPAN)
  console.log(`  旋翼三角形：${groups.map((g) => g.length / 3).join(' / ')}；机身 ${body.length / 3}`)

  /* 3) 重建：机身 + 4 个旋翼节点 */
  const uvArr = uvAcc ? Float32Array.from(uvAcc.getArray()) : null
  const nArr = norAcc ? Float32Array.from(norAcc.getArray()) : null

  function makePrim(positions, normals, uvs, indices) {
    const p = doc.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer0)
    const np = doc.createPrimitive().setAttribute('POSITION', p).setMaterial(mat)
    if (normals) np.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(normals).setBuffer(buffer0))
    if (uvs) np.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uvs).setBuffer(buffer0))
    np.setIndices(doc.createAccessor().setType('SCALAR').setArray(indices).setBuffer(buffer0))
    return np
  }

  /* 机身：沿用它自己的顶点表，只换索引 */
  const bodyMesh = doc.createMesh('drone_body')
  bodyMesh.addPrimitive(
    makePrim(arr, nArr, uvArr, Uint32Array.from(body))
  )
  const bodyNode = doc.createNode('drone_body').setMesh(bodyMesh)
  scene.addChild(bodyNode)

  /* 旋翼：先算每组顶点质心，再把顶点平移到质心为原点，节点摆回质心位置 */
  groups.forEach((g, gi) => {
    if (!g.length) return
    const set = new Set(g)
    const remap = new Map()
    const p = [], n = [], u = [], id = []
    const c = [0, 0, 0]
    let cnt = 0
    for (const vi of set) { c[0] += arr[vi * 3]; c[1] += arr[vi * 3 + 1]; c[2] += arr[vi * 3 + 2]; cnt++ }
    c[0] /= cnt; c[1] /= cnt; c[2] /= cnt
    for (const vi of g) {
      if (!remap.has(vi)) {
        remap.set(vi, p.length / 3)
        p.push(arr[vi * 3] - c[0], arr[vi * 3 + 1] - c[1], arr[vi * 3 + 2] - c[2])
        if (nArr) n.push(nArr[vi * 3], nArr[vi * 3 + 1], nArr[vi * 3 + 2])
        if (uvArr) u.push(uvArr[vi * 2], uvArr[vi * 2 + 1])
      }
      id.push(remap.get(vi))
    }
    const m2 = doc.createMesh('rotor_' + (gi + 1))
    m2.addPrimitive(makePrim(Float32Array.from(p), n ? Float32Array.from(n) : null,
      u ? Float32Array.from(u) : null, Uint32Array.from(id)))
    const node = doc.createNode('rotor_' + (gi + 1)).setMesh(m2).setTranslation([c[0], c[1], c[2]])
    scene.addChild(node)
  })

  /* 删掉原始的单网格节点 */
  for (const n2 of scene.listChildren()) {
    if (n2.getMesh() === mesh) scene.removeChild(n2)
  }
  mesh.dispose()

  await io.write(file, doc)
  console.log('  已拆成 1 机身 + 4 旋翼节点（rotor_1~4，各自原点在桨轴中心）')
}

/* ---------------- 直升机 ---------------- */

/* 三角面法线（用来看是不是「水平薄片」——旋翼桨叶都是水平面，尾翼是竖板） */
function faceNy(arr, i0, i1, i2) {
  const ax = arr[i1 * 3] - arr[i0 * 3], ay = arr[i1 * 3 + 1] - arr[i0 * 3 + 1], az = arr[i1 * 3 + 2] - arr[i0 * 3 + 2]
  const bx = arr[i2 * 3] - arr[i0 * 3], by = arr[i2 * 3 + 1] - arr[i0 * 3 + 1], bz = arr[i2 * 3 + 2] - arr[i0 * 3 + 2]
  const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx
  const l = Math.hypot(nx, ny, nz) || 1
  return ny / l
}

async function prepareHelicopter(file) {
  console.log(`\n== 直升机：${basename(file)}`)
  const doc = await io.read(file)
  const root = doc.getRoot()
  const scene = root.listScenes()[0]
  const mesh = root.listMeshes()[0]
  const prim = mesh.listPrimitives()[0]
  const posAcc = prim.getAttribute('POSITION')
  const norAcc = prim.getAttribute('NORMAL')
  const uvAcc = prim.getAttribute('TEXCOORD_0')
  const idxAcc = prim.getIndices()
  const mat = prim.getMaterial()
  const buffer = posAcc.getBuffer()

  let arr = Float32Array.from(posAcc.getArray())
  let nArr = norAcc ? Float32Array.from(norAcc.getArray()) : null
  const uvArr = uvAcc ? Float32Array.from(uvAcc.getArray()) : null
  const idx = Uint32Array.from(idxAcc.getArray())

  /* 1) 机头朝 -Z：先按最长轴转到 Z，再用「座舱粗 / 尾梁细」判哪头是机头 */
  const b0 = bbox(arr)
  const longest = b0.size.indexOf(Math.max(...b0.size))
  const m = longest === 0 ? [0, 0, 1, 0, 1, 0, -1, 0, 0]     // +X → -Z
    : longest === 2 ? [1, 0, 0, 0, 1, 0, 0, 0, 1]
      : [1, 0, 0, 0, 0, 1, 0, -1, 0]
  applyMat(arr, m)
  if (nArr) applyMatNormals(nArr, m)
  console.log(`  最长轴 ${'XYZ'[longest]} → Z`)

  /* 端面只统计「机身段」（排除顶部旋翼，桨尖会把端面面积算成几乎为 0） */
  function bodyEndArea(endSign, frac = 0.14) {
    const b = bbox(arr)
    const yLimit = b.min[1] + b.size[1] * 0.66
    const cut = endSign > 0 ? b.max[2] - b.size[2] * frac : b.min[2] + b.size[2] * frac
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, n = 0
    for (let i = 0; i < arr.length; i += 3) {
      if (arr[i + 1] > yLimit) continue
      const z = arr[i + 2]
      if (endSign > 0 ? z < cut : z > cut) continue
      n++
      if (arr[i] < x0) x0 = arr[i]
      if (arr[i] > x1) x1 = arr[i]
      if (arr[i + 1] < y0) y0 = arr[i + 1]
      if (arr[i + 1] > y1) y1 = arr[i + 1]
    }
    return n ? (x1 - x0) * (y1 - y0) : 0
  }
  const areaPlus = bodyEndArea(+1)
  const areaMinus = bodyEndArea(-1)
  /* 机头那端是「细」的：座舱是紧凑的圆弧头，机尾有水平安定面 + 垂尾 + 尾桨，
     截面反而更宽。按「粗的那头是机头」会正好转反（实测过一次） */
  const noseAtPlus = areaPlus < areaMinus
  console.log(`  机身端面 +Z=${areaPlus.toFixed(4)} -Z=${areaMinus.toFixed(4)} → 机头（细端）在 ${noseAtPlus ? '+Z' : '-Z'}`)
  if (noseAtPlus) {
    applyMat(arr, [-1, 0, 0, 0, 1, 0, 0, 0, -1])
    if (nArr) applyMatNormals(nArr, [-1, 0, 0, 0, 1, 0, 0, 0, -1])
    console.log('  绕 Y 转 180°，机头改朝 -Z')
  }

  /* 2) 全长归一 + 原点落到机身底部中心 */
  let b1 = bbox(arr)
  const s = HELI_LEN / (b1.size[2] || 1)
  applyMat(arr, [1, 0, 0, 0, 1, 0, 0, 0, 1], s)
  b1 = bbox(arr)
  const cx = (b1.min[0] + b1.max[0]) / 2
  const cz = (b1.min[2] + b1.max[2]) / 2
  applyMat(arr, [1, 0, 0, 0, 1, 0, 0, 0, 1], 1, [-cx, -b1.min[1], -cz])
  const b2 = bbox(arr)
  console.log(`  尺寸 ${(b2.size[0]).toFixed(2)}×${(b2.size[1]).toFixed(2)}×${(b2.size[2]).toFixed(2)} m（宽×高×长），原点在机身底部中心`)

  /* 3) 拆主旋翼：顶部 + 法线朝上的薄片（尾翼是竖板，法线水平，会被排除） */
  const yCut = b2.min[1] + b2.size[1] * 0.70
  const rotorTris = []
  const bodyTris = []
  for (let t = 0; t < idx.length; t += 3) {
    const i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2]
    const cy = (arr[i0 * 3 + 1] + arr[i1 * 3 + 1] + arr[i2 * 3 + 1]) / 3
    if (cy > yCut && Math.abs(faceNy(arr, i0, i1, i2)) > 0.45) rotorTris.push(i0, i1, i2)
    else bodyTris.push(i0, i1, i2)
  }
  if (rotorTris.length < 300) {
    console.log(`  ! 旋翼只切出 ${rotorTris.length / 3} 面，退回「顶面全算旋翼」`)
    rotorTris.length = 0
    bodyTris.length = 0
    const cut = b2.min[1] + b2.size[1] * 0.72
    for (let t = 0; t < idx.length; t += 3) {
      const cy = (arr[idx[t] * 3 + 1] + arr[idx[t + 1] * 3 + 1] + arr[idx[t + 2] * 3 + 1]) / 3
      if (cy > cut) rotorTris.push(idx[t], idx[t + 1], idx[t + 2])
      else bodyTris.push(idx[t], idx[t + 1], idx[t + 2])
    }
  }
  console.log(`  主旋翼 ${rotorTris.length / 3} 面；机身 ${bodyTris.length / 3} 面`)

  function makePrim(positions, normals, uvs, indices) {
    const p = doc.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer)
    const np = doc.createPrimitive().setAttribute('POSITION', p).setMaterial(mat)
    if (normals) np.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(normals).setBuffer(buffer))
    if (uvs) np.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uvs).setBuffer(buffer))
    np.setIndices(doc.createAccessor().setType('SCALAR').setArray(indices).setBuffer(buffer))
    return np
  }

  /* 4) 重建：机身 + rotor_1（顶点相对桨轴中心，节点平移回桨轴位置） */
  const bodyMesh = doc.createMesh('heli_body')
  bodyMesh.addPrimitive(makePrim(arr, nArr, uvArr, Uint32Array.from(bodyTris)))
  const bodyNode = doc.createNode('heli_body').setMesh(bodyMesh)
  scene.addChild(bodyNode)

  /* 桨轴中心 = 旋翼顶点包围盒中心（x/z 取中点，y 取桨叶根部高度） */
  let rx0 = 1e9, rx1 = -1e9, rz0 = 1e9, rz1 = -1e9, ry0 = 1e9, ry1 = -1e9
  const rset = new Set(rotorTris)
  for (const vi of rset) {
    rx0 = Math.min(rx0, arr[vi * 3]); rx1 = Math.max(rx1, arr[vi * 3])
    ry0 = Math.min(ry0, arr[vi * 3 + 1]); ry1 = Math.max(ry1, arr[vi * 3 + 1])
    rz0 = Math.min(rz0, arr[vi * 3 + 2]); rz1 = Math.max(rz1, arr[vi * 3 + 2])
  }
  const hub = [(rx0 + rx1) / 2, (ry0 + ry1) / 2, (rz0 + rz1) / 2]
  console.log(`  桨轴中心 (${hub[0].toFixed(2)}, ${hub[1].toFixed(2)}, ${hub[2].toFixed(2)})，桨盘 ${(rx1 - rx0).toFixed(2)}×${(rz1 - rz0).toFixed(2)} m`)

  const remap = new Map()
  const rp = [], rn = [], ru = [], ri = []
  for (const vi of rotorTris) {
    if (!remap.has(vi)) {
      remap.set(vi, rp.length / 3)
      rp.push(arr[vi * 3] - hub[0], arr[vi * 3 + 1] - hub[1], arr[vi * 3 + 2] - hub[2])
      if (nArr) rn.push(nArr[vi * 3], nArr[vi * 3 + 1], nArr[vi * 3 + 2])
      if (uvArr) ru.push(uvArr[vi * 2], uvArr[vi * 2 + 1])
    }
    ri.push(remap.get(vi))
  }
  const rotorMesh = doc.createMesh('rotor_1')
  rotorMesh.addPrimitive(makePrim(Float32Array.from(rp),
    rn.length ? Float32Array.from(rn) : null,
    ru.length ? Float32Array.from(ru) : null, Uint32Array.from(ri)))
  const rotorNode = doc.createNode('rotor_1').setMesh(rotorMesh).setTranslation(hub)
  scene.addChild(rotorNode)

  for (const n2 of scene.listChildren()) {
    if (n2.getMesh() === mesh) scene.removeChild(n2)
  }
  mesh.dispose()

  await io.write(file, doc)
  console.log('  已拆成 1 机身 + rotor_1（原点在桨轴中心）')
}

/* ---------------- 空投箱 ---------------- */

async function prepareAirdrop(file) {
  console.log(`\n== 空投箱：${basename(file)}`)
  const doc = await io.read(file)
  const root = doc.getRoot()
  let total = 0
  for (const mesh of root.listMeshes()) {
    for (const prim2 of mesh.listPrimitives()) {
      const pos = prim2.getAttribute('POSITION')
      if (!pos) continue
      const arr = Float32Array.from(pos.getArray())
      const nor = prim2.getAttribute('NORMAL')
      const nArr = nor ? Float32Array.from(nor.getArray()) : null

      const b0 = bbox(arr)
      const longest = b0.size.indexOf(Math.max(...b0.size))
      /* 正面朝 -Z：长边一律转到 Z 轴（箱子是对称体，转完正面就是 -Z） */
      if (longest !== 2) {
        const m = longest === 0 ? [0, 0, 1, 0, 1, 0, -1, 0, 0] : [1, 0, 0, 0, 0, 1, 0, -1, 0]
        applyMat(arr, m)
        if (nArr) applyMatNormals(nArr, m)
        console.log(`  最长轴 ${'XYZ'[longest]} → Z`)
      }

      const b1 = bbox(arr)
      const s = AIRDROP_LEN / (b1.size[2] || 1)
      applyMat(arr, [1, 0, 0, 0, 1, 0, 0, 0, 1], s)
      const b2 = bbox(arr)
      const cx = (b2.min[0] + b2.max[0]) / 2
      const cz = (b2.min[2] + b2.max[2]) / 2
      /* 原点 → 箱体底部中心：落地即贴地，不悬空也不陷进地板 */
      applyMat(arr, [1, 0, 0, 0, 1, 0, 0, 0, 1], 1, [-cx, -b2.min[1], -cz])
      const b3 = bbox(arr)
      console.log(`  尺寸 ${b3.size[0].toFixed(2)}×${b3.size[1].toFixed(2)}×${b3.size[2].toFixed(2)} m，原点在箱体底部中心`)

      pos.setArray(arr)
      if (nArr) nor.setArray(nArr)
      total += prim2.getIndices() ? prim2.getIndices().getCount() / 3 : 0
    }
  }
  await io.write(file, doc)
  console.log(`  三角面 ${Math.round(total)}`)
}

/* ---------------- 压缩 ---------------- */

function shrinkTextures(file, maxSide) {
  const py = join(here, 'shrink_textures.py')
  if (!existsSync(py)) return
  try {
    execFileSync('python', [py, file, String(maxSide || 1024), '88'], { stdio: 'inherit' })
  } catch (e) {
    console.log('  贴图缩减跳过（需要 Pillow）:', e.message.split('\n')[0])
  }
}

function pack(file, si, extra) {
  const out = file.replace(/\.glb$/, '.packed.glb')
  console.log(`  压缩：-cc -si ${si}${extra ? ' ' + extra : ''}`)
  const args = ['--yes', 'gltfpack@1.3.0', '-i', file, '-o', out, '-cc', '-si', String(si)]
  if (extra) args.push(...extra.split(' '))
  execFileSync('npx', args, { stdio: 'inherit', shell: true })
  const a = statSync(file).size
  const b = statSync(out).size
  renameSync(out, file)
  console.log(`  ${(a / 1048576).toFixed(2)} MB → ${(b / 1048576).toFixed(2)} MB (${((b / a) * 100).toFixed(1)}%)`)
}

/* ---------------- main ---------------- */

const which = process.argv[2] || 'all'
const gun = join(ROOT, 'assets', 'models', 'weapons', 'gun_default.glb')
const drone = join(ROOT, 'assets', 'models', 'props', 'drone.glb')
const heli = join(ROOT, 'assets', 'models', 'props', 'helicopter.glb')
const airdrop = join(ROOT, 'assets', 'models', 'props', 'airdrop.glb')

if ((which === 'all' || which === 'gun') && existsSync(gun)) {
  await prepareGun(gun)
  shrinkTextures(gun, 1024)
  pack(gun, 0.9)
} else if (which === 'gun') {
  console.log('没有 assets/models/weapons/gun_default.glb')
}

if ((which === 'all' || which === 'drone') && existsSync(drone)) {
  await prepareDrone(drone)
  shrinkTextures(drone, 1024)
  /* 无人机原始 20 万面，手机上跑 6 架会直接卡死：按目标 1.5 万面折算简化率 */
  const tri = 209650
  const si = Math.max(0.05, Math.min(0.9, 15000 / tri))
  console.log(`  目标 ≈1.5 万面 → -si ${si.toFixed(2)}`)
  /* -kn：保住 rotor_1~4 这些命名节点，否则 gltfpack 会把同材质的网格合并成一整块 */
  pack(drone, si.toFixed(2), '-kn')
} else if (which === 'drone') {
  console.log('没有 assets/models/props/drone.glb')
}

if ((which === 'all' || which === 'heli') && existsSync(heli)) {
  await prepareHelicopter(heli)
  shrinkTextures(heli, 1024)
  /* -kn：保住 rotor_1 这个命名节点，否则 gltfpack 会和机身合并成一整块 */
  pack(heli, 0.9, '-kn')
} else if (which === 'heli') {
  console.log('没有 assets/models/props/helicopter.glb')
}

if ((which === 'all' || which === 'airdrop') && existsSync(airdrop)) {
  await prepareAirdrop(airdrop)
  shrinkTextures(airdrop, 1024)
  pack(airdrop, 0.9)
} else if (which === 'airdrop') {
  console.log('没有 assets/models/props/airdrop.glb')
}
