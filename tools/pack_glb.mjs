/* 批量压缩 assets/models 下的 glb：gltfpack -cc -si
 * 用法：node tools/pack_glb.mjs [keepRatio]
 *   keepRatio 默认 0.9，代表保留 90% 三角形；低于 0.6 细节会糊
 * 产物写到同目录 .packed.glb，并打印前后体积对比。
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', 'assets', 'models')
const keep = process.argv[2] || '0.9'

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, out)
    else if (name.toLowerCase().endsWith('.glb') && !name.includes('.packed.')) out.push(p)
  }
  return out
}

const files = walk(root)
if (!files.length) {
  console.log('assets/models 下没有 .glb 可压')
  process.exit(0)
}

let before = 0
let after = 0
for (const f of files) {
  const out = join(dirname(f), basename(f, '.glb') + '.packed.glb')
  try {
    execFileSync('npx', ['--yes', 'gltfpack@1.3.0', '-i', f, '-o', out, '-cc', '-si', keep], {
      stdio: 'inherit',
      shell: true,
    })
    const a = statSync(f).size
    const b = statSync(out).size
    before += a
    after += b
    console.log(
      `${basename(f)}: ${(a / 1048576).toFixed(2)} MB → ${(b / 1048576).toFixed(2)} MB (${((b / a) * 100).toFixed(1)}%)`
    )
  } catch (e) {
    console.error('压缩失败:', basename(f), e.message)
  }
}

if (after) {
  console.log(`合计: ${(before / 1048576).toFixed(2)} MB → ${(after / 1048576).toFixed(2)} MB (${((after / before) * 100).toFixed(1)}%)`)
  console.log('确认无误后把 .packed.glb 改名覆盖原文件即可；manifest 不用动。')
}
