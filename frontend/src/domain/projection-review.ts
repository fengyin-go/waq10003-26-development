import type {
  EntryRow,
  ReviewBatch,
  ReviewMissing,
  ReviewPointResult,
  ReviewReport,
  ReviewVersionResult,
} from '@/data/types'
import { GRID_CHECK_POINTS } from '@/data/review-seed'

export type GridName = '西格网' | '东格网' | '北格网'

export type ReportSelection = {
  rowId: number
  registration: string
  version: string
  values: Record<string, string>
}

export type SupplementEntry = {
  rowId: number
  registration: string
  version: string
  point: string
  value: string
}

export type SubmitOutcome = {
  ok: boolean
  message: string
  batch?: ReviewBatch
}

const GRID_ORDER: GridName[] = ['西格网', '东格网', '北格网']

export function gridOfRow(row: EntryRow): GridName | null {
  const haystack = String(row['中央子午线'] ?? '') + String(row['投影名称'] ?? '') + String(row['附注'] ?? '')
  for (const grid of GRID_ORDER) {
    if (haystack.includes(grid)) return grid
  }
  return null
}

export function expectedPoints(grid: string) {
  return (GRID_CHECK_POINTS[grid]?.points ?? []).map((point) => ({ ...point }))
}

/** 本批登记号：西格网 PR-W26、东格网 PR-E26、北格网 PR-N26。 */
export const BATCH_REGISTRATIONS = ['PR-W26', 'PR-E26', 'PR-N26']

export function canJoinBatch(registration: string): boolean {
  return BATCH_REGISTRATIONS.includes(registration)
}

export function versionLabel(registration: string, version: string): string {
  return `${registration} ${version}`
}

export function versionKey(registration: string, version: string): string {
  return `${registration}\u0000${version}`
}

export function batchVersionKey(ref: { registration: string; version: string }): string {
  return versionKey(ref.registration, ref.version)
}

function parseCoordinate(raw: string | number | undefined): number | null {
  if (raw === undefined || raw === null) return null
  const text = String(raw).trim()
  if (!text) return null
  const value = Number(text)
  if (!Number.isFinite(value)) return null
  return Math.abs(value) < 1e9 ? Math.round(value * 1000) / 1000 : null
}

function coordinatesEqual(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-9
}

function attemptNote(expected: number, actual: number | null, passed: boolean): string {
  if (actual === null) return '未提交核对值'
  if (passed) return `核对值 ${actual.toFixed(3)} 与下发值 ${expected.toFixed(3)} 一致`
  return `核对值 ${actual.toFixed(3)} 与下发值 ${expected.toFixed(3)} 不符`
}

function evaluatePoint(
  point: { key: string; point: string; area: string; east: number },
  grid: string,
  reportId: string,
  at: string,
  actual: number | null,
  previous?: ReviewPointResult,
): ReviewPointResult {
  const passed = actual !== null && coordinatesEqual(actual, point.east)
  const attempt = {
    reportId,
    at,
    actual,
    passed,
    note: attemptNote(point.east, actual, passed),
  }
  const attempts = [...(previous?.attempts ?? []), attempt]
  const latest = attempts[attempts.length - 1]
  return {
    key: point.key,
    point: point.point,
    area: point.area,
    grid,
    expected: point.east,
    attempts,
    passed: attempts.some((item) => item.passed) || latest.passed,
    actual: latest.actual,
    reviewedAt: latest.at,
  }
}

export function computeMissing(batch: ReviewBatch): ReviewMissing[] {
  const missing: ReviewMissing[] = []
  for (const version of batch.versions) {
    for (const point of version.points) {
      if (point.passed) continue
      missing.push({
        rowId: version.rowId,
        registration: version.registration,
        version: version.version,
        grid: version.grid,
        point: point.point,
        area: point.area,
        expected: point.expected,
        actual: point.actual,
        reason: point.attempts.length ? point.attempts[point.attempts.length - 1].note : '未提交核对值',
      })
    }
  }
  return missing
}

function settleBatch(batch: ReviewBatch): ReviewBatch {
  const versions = batch.versions.map((version) => ({
    ...version,
    status: version.points.every((point) => point.passed) ? ('已通过' as const) : ('待补' as const),
  }))
  const missing = computeMissing({ ...batch, versions })
  return { ...batch, versions, missing, complete: missing.length === 0, updatedAt: batch.updatedAt }
}

/** 一次提交覆盖勾选的多个版次：登记号、版次与控制点必须逐一对应。 */
export function submitBatchReport(
  rows: EntryRow[],
  selections: ReportSelection[],
  batchId: string,
  reportId: string,
  at: string,
): SubmitOutcome {
  if (!selections.length) {
    return { ok: false, message: '本批至少要勾选一个版次' }
  }
  const seen = new Set<number>()
  const versions: ReviewVersionResult[] = []
  for (const selection of selections) {
    if (seen.has(selection.rowId)) {
      return { ok: false, message: `版次 ${versionLabel(selection.registration, selection.version)} 重复勾选` }
    }
    seen.add(selection.rowId)
    const row = rows.find((item) => Number(item.id) === selection.rowId)
    if (!row) {
      return { ok: false, message: `台账中找不到登记号 ${selection.registration} 的版次 ${selection.version}` }
    }
    const rowRegistration = String(row['登记编号'] ?? '')
    const rowVersion = String(row['生效版本'] ?? '')
    if (rowRegistration !== selection.registration || rowVersion !== selection.version) {
      return {
        ok: false,
        message: `报告里的登记号/版次与台账不一致：应为 ${rowRegistration} ${rowVersion}，报告写的是 ${selection.registration} ${selection.version}`,
      }
    }
    const grid = gridOfRow(row)
    if (!grid) {
      return { ok: false, message: `${rowRegistration} ${rowVersion} 无法确定所属格网` }
    }
    const points = expectedPoints(grid)
    if (!points.length) {
      return { ok: false, message: `${grid} 没有本批下发的控制点` }
    }
    const allowed = new Set(points.map((point) => point.point))
    const provided = Object.keys(selection.values)
    const foreign = provided.filter((key) => !allowed.has(key))
    if (foreign.length) {
      return {
        ok: false,
        message: `${versionLabel(rowRegistration, rowVersion)} 的报告含不属于 ${grid} 的控制点：${foreign.join('、')}`,
      }
    }
    const pointResults: ReviewPointResult[] = []
    for (const point of points) {
      const actual = parseCoordinate(selection.values[point.point])
      if (actual === null) {
        return {
          ok: false,
          message: `${versionLabel(rowRegistration, rowVersion)} 缺少 ${point.point} 的有效核对值（${grid} 下发 ${point.east.toFixed(3)}）`,
        }
      }
      pointResults.push(evaluatePoint(point, grid, reportId, at, actual))
    }
    versions.push({
      rowId: Number(row.id),
      registration: rowRegistration,
      version: rowVersion,
      projectionName: String(row['投影名称'] ?? ''),
      grid,
      points: pointResults,
      status: pointResults.every((point) => point.passed) ? '已通过' : '待补',
      reportIds: [reportId],
    })
  }
  const report: ReviewReport = {
    id: reportId,
    at,
    kind: '初次',
    selections: versions.map((version) => ({
      registration: version.registration,
      version: version.version,
      grid: version.grid,
      points: version.points.map((point) => point.point),
    })),
  }
  const batch = settleBatch({
    id: batchId,
    createdAt: at,
    updatedAt: at,
    versions,
    complete: false,
    missing: [],
    reports: [report],
  })
  return { ok: true, message: `复核报告已提交：${versions.map((version) => `${version.grid} ${versionLabel(version.registration, version.version)}`).join('；')}`, batch }
}

/** 补交只追加原批缺失的点；已经通过的点不重复记录。 */
export function supplementBatchReport(
  batch: ReviewBatch,
  rows: EntryRow[],
  entries: SupplementEntry[],
  reportId: string,
  at: string,
): SubmitOutcome {
  if (batch.complete) {
    return { ok: false, message: '本批已经全部通过，不再接收补交报告' }
  }
  if (!entries.length) {
    return { ok: false, message: '没有需要补交的控制点' }
  }
  const clone: ReviewBatch = JSON.parse(JSON.stringify(batch)) as ReviewBatch
  const missingKeys = new Set(clone.missing.map((item) => `${item.registration}\u0000${item.version}\u0000${item.point}`))
  const changed: { registration: string; version: string; grid: string; points: string[] }[] = []
  for (const entry of entries) {
    const key = `${entry.registration}\u0000${entry.version}\u0000${entry.point}`
    if (!missingKeys.has(key)) {
      return {
        ok: false,
        message: `本批没有 ${entry.registration} ${entry.version} 的 ${entry.point} 待补点；已通过的控制点不重复记录，同号旧版也不能补入本批`,
      }
    }
    missingKeys.delete(key)
    const version = clone.versions.find(
      (item) => item.registration === entry.registration && item.version === entry.version,
    )
    if (!version) {
      return { ok: false, message: `本批没有登记号 ${entry.registration} 的版次 ${entry.version}` }
    }
    const row = rows.find((item) => Number(item.id) === entry.rowId)
    if (!row || String(row['登记编号'] ?? '') !== entry.registration || String(row['生效版本'] ?? '') !== entry.version) {
      return {
        ok: false,
        message: `补交报告里的登记号/版次与台账不一致：${entry.registration} ${entry.version}`,
      }
    }
    const definition = expectedPoints(version.grid).find((point) => point.point === entry.point)
    if (!definition) {
      return { ok: false, message: `${version.grid} 的 ${versionLabel(entry.registration, entry.version)} 不含控制点 ${entry.point}` }
    }
    const actual = parseCoordinate(entry.value)
    if (actual === null) {
      return { ok: false, message: `补交的 ${entry.point} 缺少有效核对值（下发 ${definition.east.toFixed(3)}）` }
    }
    const pointIndex = version.points.findIndex((point) => point.point === entry.point)
    if (pointIndex < 0) {
      return { ok: false, message: `本批 ${versionLabel(entry.registration, entry.version)} 没有控制点 ${entry.point}` }
    }
    version.points[pointIndex] = evaluatePoint(
      definition,
      version.grid,
      reportId,
      at,
      actual,
      version.points[pointIndex],
    )
    version.reportIds = [...version.reportIds, reportId]
    const group = changed.find(
      (item) => item.registration === entry.registration && item.version === entry.version,
    )
    if (group) {
      if (!group.points.includes(entry.point)) group.points.push(entry.point)
    } else {
      changed.push({ registration: entry.registration, version: entry.version, grid: version.grid, points: [entry.point] })
    }
  }
  clone.reports.push({ id: reportId, at, kind: '补交', selections: changed })
  clone.updatedAt = at
  return { ok: true, message: '补交报告已计入原复核批次', batch: settleBatch(clone) }
}

/** 批次里已通过的版次应落到投影参数台账；未通过版次保持原状态。 */
export function versionsToConfirm(batch: ReviewBatch): { rowId: number; registration: string; version: string }[] {
  return batch.versions
    .filter((version) => version.status === '已通过')
    .map((version) => ({
      rowId: version.rowId,
      registration: version.registration,
      version: version.version,
    }))
}

/** 交付依据只取同一批里西、东两侧 E26 的结论，两个格网的数不能相互顶替。 */
export function pickDeliveryBasis(batches: ReviewBatch[]): ReviewBatch | null {
  const candidates = batches
    .filter((batch) => {
      const west = batch.versions.find((version) => version.grid === '西格网')
      const east = batch.versions.find((version) => version.grid === '东格网')
      return !!west && !!east
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
  for (const batch of candidates) {
    const westPoint = batch.versions.find((version) => version.grid === '西格网')?.points.find((point) => point.point === 'E26')
    const eastPoint = batch.versions.find((version) => version.grid === '东格网')?.points.find((point) => point.point === 'E26')
    if (!westPoint || !eastPoint) continue
    if (westPoint.passed && eastPoint.passed) return batch
  }
  return null
}

export function describeDeliveryBasis(
  batch: ReviewBatch,
  westPoint: ReviewPointResult,
  eastPoint: ReviewPointResult,
  grid: '西格网' | '东格网',
): string {
  const westVersion = batch.versions.find((version) => version.grid === '西格网')
  const eastVersion = batch.versions.find((version) => version.grid === '东格网')
  const delivered = grid === '西格网' ? westPoint : eastPoint
  return [
    `复核批次 ${batch.id}（${batch.createdAt}）`,
    `西格网 ${versionLabel(String(westVersion?.registration ?? ''), String(westVersion?.version ?? ''))} E26 ${westPoint.expected.toFixed(3)}`,
    `东格网 ${versionLabel(String(eastVersion?.registration ?? ''), String(eastVersion?.version ?? ''))} E26 ${eastPoint.expected.toFixed(3)}`,
    `交付格网 ${grid}，成果东坐标 ${delivered.expected.toFixed(3)}`,
    '另一格网的核对值保留在原复核材料中，不作为同格网的成果。',
  ].join('；')
}
