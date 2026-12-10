import type { EntryRow } from './types'

// 台账里 3600 条历史旧版：不参加本批复核，用来检验大台账下的分页与动作耗时。
// 每条附注固定 320 个汉字，模拟真实台账里较长的说明字段。
const NOTE_UNIT = '旧版投影复核情况说明：本版仅作历史留档，不参与本批控制点试算与复核。'
const NOTE_PAD = '北岭控制网历次重测的投影参数变更均登记在案，供后续查考。'

function noteOf(index: number): string {
  let text = `第${index + 1}条${NOTE_UNIT}${NOTE_PAD}`
  while (text.length < 320) {
    text += NOTE_PAD
  }
  return text.slice(0, 320)
}

let cached: EntryRow[] | null = null

export function projectionHistoryRows(): EntryRow[] {
  if (cached) return cached.slice()
  const rows: EntryRow[] = []
  for (let i = 0; i < 3600; i += 1) {
    const serial = String(i + 1).padStart(4, '0')
    rows.push({
      id: 1000 + i,
      status: '已确认',
      pending: false,
      abnormal: false,
      '投影名称': `历史投影参数 H-${serial}`,
      '中央子午线': '历史格网',
      '投影面高程': '历史格网',
      '登记编号': `PROJ-OLD-${serial}`,
      '负责人': '档案组',
      '生效版本': `H-${serial}`,
      '附注': noteOf(i),
    })
  }
  cached = rows
  return rows.slice()
}
