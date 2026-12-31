import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
const walk = (d, b = d, o = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    if (e.isDirectory()) walk(p, b, o)
    else o.push(path.relative(b, p).replace(/\\/g, '/'))
  }
  return o
}
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const A = walk('dist').sort()
const B = walk('bundle-v2/dist').sort()
const sa = new Set(A)
const sb = new Set(B)
const onlyA = A.filter((x) => !sb.has(x))
const onlyB = B.filter((x) => !sa.has(x))
const diff = []
for (const f of A) {
  if (sb.has(f) && sha('dist/' + f) !== sha('bundle-v2/dist/' + f)) diff.push(f)
}
console.log(JSON.stringify({ filesA: A.length, filesB: B.length, onlyA, onlyB, diff }, null, 1))
// P7.21 审计补强：lib 是 index.js 的直接运行依赖（bundle-v2/lib 为镜像）；此前只比 dist/
// 导致 bundle-v2/index.js 引用 canUseBridgeTools 但 bundle-v2/lib/assistant-scope.js 缺导出而无法加载。
// 已知的陈旧重复目录 lib/lib/（无引用、bundle-v2 无对应）不纳入镜像比较。
const LA = walk('lib').filter((x) => !x.startsWith('lib/')).sort()
const LB = walk('bundle-v2/lib').sort()
const lsa = new Set(LA)
const lsb = new Set(LB)
const libOnlyA = LA.filter((x) => !lsb.has(x))
const libOnlyB = LB.filter((x) => !lsa.has(x))
const libDiff = []
for (const f of LA) {
  if (lsb.has(f) && sha('lib/' + f) !== sha('bundle-v2/lib/' + f)) libDiff.push(f)
}
console.log('lib mirror', JSON.stringify({ filesA: LA.length, filesB: LB.length, onlyA: libOnlyA, onlyB: libOnlyB, diff: libDiff }, null, 1))
console.log('index.js mirror', sha('index.js') === sha('bundle-v2/index.js'))
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const pkgb = JSON.parse(fs.readFileSync('bundle-v2/package.json', 'utf8'))
console.log('pkg versions', pkg.version, pkgb.version, 'dsh equal', JSON.stringify(pkg.dsh) === JSON.stringify(pkgb.dsh))
const hooks = []
const scan = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    if (e.isDirectory()) scan(p)
    else if (/\.(js|cjs|mjs|json|html|css|yml)$/.test(e.name)) {
      const s = fs.readFileSync(p, 'utf8')
      for (const k of ['remote-debugging-port', '9223', 'P3-QA-TEMP']) {
        if (s.includes(k)) hooks.push(p + ' :: ' + k)
      }
    }
  }
}
scan('dist')
console.log('hooks', hooks)
const baks = walk('dist').filter((f) => /bak|\.orig$/.test(f))
console.log('baks', baks)
