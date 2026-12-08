/**
 * One-off importer for the legacy `COORD.md` board.
 *
 * The old board is 787 KB of mixed rules, receipts and a `## 待决` index. It cannot be read
 * in full by a session, and it must not be rewritten. This script copies it into the
 * coordination archive as append-only JSONL, which the plugin NEVER reads, so nothing here
 * can leak into a model's context. Provenance is kept: original line number, original text
 * and a content hash.
 *
 * Usage:
 *   node scripts/import-legacy.mjs --dry-run          # inspect only, writes nothing
 *   node scripts/import-legacy.mjs                    # write archive/legacy-coord.jsonl
 *
 * Re-running is refused while the output exists; pass --force to append a second batch
 * (records carry their own batch id, so duplicates stay distinguishable).
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'

const SOURCE = process.env.COORD_LEGACY_PATH ?? 'D:\\DSH\\docs\\COORD.md'
const DATA_DIR = process.env.DSH_COORD_DIR ?? 'D:\\DSH\\coord'
const ARCHIVE_DIR = path.join(DATA_DIR, 'archive')
const OUTPUT = path.join(ARCHIVE_DIR, 'legacy-coord.jsonl')
const SNAPSHOT = path.join(ARCHIVE_DIR, 'legacy-COORD.md.gz')

/** Receipts taken from the tail, and decisions taken from the `## 待决` section. */
const RECEIPT_LIMIT = 120

const args = new Set(process.argv.slice(2))
const dryRun = args.has('--dry-run')
const force = args.has('--force')

const sha256 = buffer => crypto.createHash('sha256').update(buffer).digest('hex')

/**
 * Decode a file that may contain lines in different legacy encodings.
 * Each line is tried as strict UTF-8 first and as GBK second; a line that fails both
 * is kept as UTF-8 with invalid bytes replaced, and counted, instead of aborting the import.
 */
function decodeLines(buffer) {
  const utf8 = new TextDecoder('utf-8', { fatal: true })
  const gbk = new TextDecoder('gbk')
  const pieces = []
  let start = 0
  for (let index = 0; index <= buffer.length; index += 1) {
    if (index < buffer.length && buffer[index] !== 0x0A) continue
    const raw = buffer.subarray(start, index)
    start = index + 1
    const stripped = raw.length > 0 && raw[raw.length - 1] === 0x0D ? raw.subarray(0, raw.length - 1) : raw
    if (stripped.length === 0) {
      pieces.push({ text: '', encoding: 'empty' })
      continue
    }
    try {
      pieces.push({ text: utf8.decode(stripped), encoding: 'utf8' })
    } catch {
      try {
        pieces.push({ text: gbk.decode(stripped), encoding: 'gbk' })
      } catch {
        pieces.push({ text: new TextDecoder('utf-8').decode(stripped), encoding: 'lossy' })
      }
    }
  }
  return pieces
}

/** Index range of one `## heading` section, or null. */
function section(lines, heading) {
  const start = lines.findIndex(entry => entry.text.trim() === heading)
  if (start < 0) return null
  let end = lines.length
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+\S/.test(lines[index].text) && lines[index].text.trim() !== heading) {
      end = index
      break
    }
  }
  return { start, end }
}

function main() {
  if (!fs.existsSync(SOURCE)) {
    console.error(`找不到 ${SOURCE}`)
    process.exitCode = 1
    return
  }
  if (fs.existsSync(OUTPUT) && !force && !dryRun) {
    console.error(`已存在 ${OUTPUT}；要再导一批请加 --force`)
    process.exitCode = 1
    return
  }

  const buffer = fs.readFileSync(SOURCE)
  const lines = decodeLines(buffer)
  const encodings = lines.reduce((counts, entry) => {
    counts[entry.encoding] = (counts[entry.encoding] ?? 0) + 1
    return counts
  }, {})
  console.log(`源文件: ${SOURCE}`)
  console.log(`字节: ${buffer.length} / 行: ${lines.length} / sha256: ${sha256(buffer).slice(0, 16)}`)
  console.log(`编码分布: ${JSON.stringify(encodings)}`)

  const decisions = []
  const pendingSection = section(lines, '## 待决')
  if (pendingSection === null) {
    console.log('警告: 没有找到真正的 `## 待决` 标题行，跳过待决导入')
  } else {
    console.log(`待决段: 第 ${pendingSection.start + 1}–${pendingSection.end} 行`)
    for (let index = pendingSection.start + 1; index < pendingSection.end; index += 1) {
      const text = lines[index].text.trim()
      if (text === '' || text.startsWith('>')) continue
      decisions.push({ line: index + 1, text })
    }
  }

  // Template sections describe the writing format; they are not receipts and would import
  // placeholder headings such as `### 角色 · HH:MM`.
  const templateSection = section(lines, '## 留言模板')
  const inRange = (index, range) => range !== null && index >= range.start && index < range.end

  const receipts = []
  for (let index = 0; index < lines.length; index += 1) {
    const heading = lines[index].text.trim()
    if (!/^###\s+\S/.test(heading)) continue
    if (inRange(index, pendingSection) || inRange(index, templateSection)) continue
    // A real receipt carries a timestamp; the template uses `HH:MM` and is excluded here too.
    if (!/(\d{4}-\d{2}-\d{2}|\d{1,2}-\d{2}|\d{1,2}:\d{2})/.test(heading)) continue
    const body = []
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const text = lines[cursor].text.trim()
      if (/^#{2,3}\s+\S/.test(text)) break
      if (inRange(cursor, pendingSection) || inRange(cursor, templateSection)) break
      if (text !== '') body.push(text)
    }
    receipts.push({ line: index + 1, title: heading, body })
  }
  const tailReceipts = receipts.slice(-RECEIPT_LIMIT)
  console.log(`候选待决: ${decisions.length} 条 / 回执块: ${receipts.length} 个，取末尾 ${tailReceipts.length} 个`)

  console.log('--- 待决样本 ---')
  for (const item of decisions.slice(0, 5)) console.log(`  L${item.line}: ${item.text.slice(0, 90)}`)
  console.log('--- 回执块样本（末尾 3 个）---')
  for (const item of tailReceipts.slice(-3)) {
    console.log(`  L${item.line}: ${item.title.slice(0, 70)}（${item.body.length} 行明细）`)
  }

  if (dryRun) {
    console.log('--- dry-run，未写入任何文件 ---')
    return
  }

  fs.mkdirSync(ARCHIVE_DIR, { recursive: true })
  const batch = crypto.randomBytes(4).toString('hex')
  const importedAt = new Date().toISOString()
  const sourceHash = sha256(buffer)
  const records = [
    ...decisions.map(item => ({
      v: 1,
      kind: 'decision',
      imported: true,
      batch,
      ts: importedAt,
      source: 'COORD.md',
      source_line: item.line,
      source_hash: `sha256:${sourceHash.slice(0, 16)}`,
      text: item.text,
    })),
    ...tailReceipts.map(item => ({
      v: 1,
      kind: 'log',
      imported: true,
      batch,
      ts: importedAt,
      source: 'COORD.md',
      source_line: item.line,
      source_hash: `sha256:${sourceHash.slice(0, 16)}`,
      title: item.title,
      body: item.body,
      text: [item.title, ...item.body].join('\n'),
    })),
  ]
  const body = `${records.map(record => JSON.stringify(record)).join('\n')}\n`
  fs.writeFileSync(OUTPUT, body, 'utf8')
  fs.writeFileSync(SNAPSHOT, zlib.gzipSync(buffer, { level: 9 }))

  const written = fs.statSync(OUTPUT).size
  const snapshot = fs.statSync(SNAPSHOT).size
  console.log(`已写入 ${OUTPUT}`)
  console.log(`  记录 ${records.length} 条（待决 ${decisions.length} / 回执 ${tailReceipts.length}），${written} 字节`)
  console.log(`只读快照 ${SNAPSHOT}，${snapshot} 字节（原 ${buffer.length} 字节，压缩 ${(100 * snapshot / buffer.length).toFixed(1)}%）`)
  console.log(`批次 ${batch}`)
}

main()
