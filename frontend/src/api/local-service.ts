import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, resetRows, saveRows } from '@/data/local-store'
import {
  allBatches,
  allDeliveries,
  deliveryFor,
  draftFor,
  saveBatches,
  saveDelivery,
  saveDraft,
} from '@/data/review-store'
import type {
  ActionResult,
  DeliveryBasis,
  DeliveryGrid,
  EntryRow,
  ModuleMeta,
  OverviewResult,
  PageResult,
  ReviewBatch,
  ReviewPointResult,
  ReviewVersionResult,
} from '@/data/types'
import { domainFor } from '@/domain'
import {
  batchVersionKey,
  describeDeliveryBasis,
  expectedPoints,
  gridOfRow,
  pickDeliveryBasis,
  supplementBatchReport,
  submitBatchReport,
  versionsToConfirm,
  type SupplementEntry,
} from '@/domain/projection-review'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

const SHARED_EDGE_MARK = /E26|CT-E26/

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

/** 大台账按页取数：只返回当前页，避免一次渲染几千条旧版。 */
export function listEntries(
  key: string,
  filters: Record<string, string> = {},
  page = 1,
): PageResult {
  const meta = moduleMeta(key)
  const matched = filterRows(listRows(key), filters)
  const total = matched.length
  const size = meta.pageSize && meta.pageSize > 0 ? meta.pageSize : total
  const current = size > 0 ? Math.min(Math.max(1, Math.trunc(page) || 1), Math.max(1, Math.ceil(total / size))) : 1
  const start = (current - 1) * size
  const items = size > 0 ? matched.slice(start, start + size) : matched
  return { items, total, page: current, size }
}

export function getEntries(key: string, ids: number[]): EntryRow[] {
  const wanted = new Set(ids.map(Number))
  return listRows(key).filter((row) => wanted.has(Number(row.id)))
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `缺少必填字段：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

export function isSharedEdgeRow(row: EntryRow): boolean {
  return SHARED_EDGE_MARK.test(String(row['转换参数'] ?? '')) ||
    SHARED_EDGE_MARK.test(String(row['登记编号'] ?? ''))
}

export function statusCounts(key: string): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const row of listRows(key)) {
    const status = String(row.status ?? '')
    counts[status] = (counts[status] ?? 0) + 1
  }
  return counts
}

function normalizeRow(row: EntryRow, meta: ModuleMeta, target: string, action: string): EntryRow {
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  return {
    ...row,
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  if (key === 'transform' && action === '确认记录' && isSharedEdgeRow(rows[index])) {
    return {
      ok: false,
      message: '共边 E26 待办须交付单格网定位成果：请点「确认记录」从交付面板登记成果，两侧 E26 均复核通过后才能办结',
    }
  }
  if (key === 'projection' && action === '确认记录') {
    const row = rows[index]
    const batch = allBatches().find((item) =>
      item.versions.some((version) => version.rowId === Number(row.id) && batchVersionKey(version) === `${row['登记编号']}\u0000${row['生效版本']}`),
    )
    if (batch) {
      const version = batch.versions.find((item) => item.rowId === Number(row.id))
      if (version && version.status !== '已通过') {
        return {
          ok: false,
          message: `${row['登记编号']} ${row['生效版本']} 属原复核批次 ${batch.id} 且尚未全部通过，请在原批补交所缺控制点，不能单独确认`,
        }
      }
    }
  }
  const next = [...rows]
  next[index] = normalizeRow(rows[index], meta, target, action)
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」` }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const extra = meta.delivery ? ['交付状态', '交付批次', '交付版次'] : []
  const header = ['id', ...meta.fields, 'status', ...extra]
  const deliveries = meta.delivery ? allDeliveries() : []
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    const delivery = deliveries.find((item) => item.transformId === Number(row.id))
    lines.push(
      [
        row.id,
        ...meta.fields.map((field) => row[field] ?? ''),
        row.status,
        ...(meta.delivery ? [delivery ? '已交付' : '未交付', delivery?.batchId ?? '', delivery?.versions ?? ''] : []),
      ]
        .map(csvCell)
        .join(','),
    )
  }
  return { filename: `${meta.key}.csv`, content: `﻿${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}

export function getOverview() {
  const all = allRows()
  const cpoints = all['cpoint'] || []
  const levelings = all['leveling'] || []
  const adjustments = all['adjustment'] || []
  const datapacks = all['datapack'] || []
  return {
    totalControlPoints: cpoints.length,
    confirmedControlPoints: cpoints.filter(c => c.status === '已确认').length,
    pendingLevelings: levelings.filter(l => l.pending).length,
    completedAdjustments: adjustments.filter(a => a.status === '已确认').length,
    pendingDeliveries: datapacks.filter(d => d.pending).length,
  }
}

/* -------- 投影参数批量复核 -------- */

function nowStamp(): string {
  return new Date().toISOString()
}

function nextBatchId(): string {
  const used = new Set(allBatches().map((batch) => batch.id))
  let serial = 1
  while (used.has(`RB-${serial}`)) serial += 1
  return `RB-${serial}`
}

function nextReportId(batch: ReviewBatch | null): string {
  if (!batch) return 'RR-1'
  const used = new Set(batch.reports.map((report) => report.id))
  let serial = 1
  while (used.has(`RR-${serial}`)) serial += 1
  return `RR-${serial}`
}

function confirmPassedVersions(batch: ReviewBatch): void {
  const targets = versionsToConfirm(batch)
  if (!targets.length) return
  const rows = listRows('projection')
  const wanted = new Set(targets.map((item) => item.rowId))
  const next = rows.map((row) => {
    if (!wanted.has(Number(row.id))) return row
    const target = targets.find((item) => item.rowId === Number(row.id))
    if (!target || String(row['登记编号']) !== target.registration || String(row['生效版本']) !== target.version) {
      return row
    }
    return { ...row, status: '已确认', pending: false, abnormal: false }
  })
  saveRows('projection', next)
}

function replaceBatch(batch: ReviewBatch): void {
  const rest = allBatches().filter((item) => item.id !== batch.id)
  saveBatches([...rest, batch].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)))
}

export function submitProjectionReview(
  selections: { rowId: number; values: Record<string, string> }[],
): ActionResult & { batch?: ReviewBatch } {
  const rows = listRows('projection')
  const existing = allBatches()
  const selectedIds = selections.map((item) => Number(item.rowId))
  for (const rowId of selectedIds) {
    const row = rows.find((item) => Number(item.id) === rowId)
    if (!row) return { ok: false, message: `台账中找不到编号 ${rowId} 的投影参数` }
    if (String(row.status) === '已确认') {
      return { ok: false, message: `${row['登记编号']} ${row['生效版本']} 已是已确认状态，不参加本批复核` }
    }
    if (!gridOfRow(row)) {
      return { ok: false, message: `${row['登记编号']} ${row['生效版本']} 不属于本批的西格网、东格网或北格网` }
    }
    const inBatch = existing.find((batch) => batch.versions.some((version) => version.rowId === rowId))
    if (inBatch) {
      return {
        ok: false,
        message: `${row['登记编号']} ${row['生效版本']} 已在复核批次 ${inBatch.id}，请在该批补交所缺控制点，不能另起一批`,
      }
    }
  }
  const batchId = nextBatchId()
  const reportId = 'RR-1'
  const at = nowStamp()
  const reportSelections = selections.map((selection) => {
    const row = rows.find((item) => Number(item.id) === Number(selection.rowId))!
    return {
      rowId: Number(row.id),
      registration: String(row['登记编号'] ?? ''),
      version: String(row['生效版本'] ?? ''),
      values: selection.values,
    }
  })
  const outcome = submitBatchReport(rows, reportSelections, batchId, reportId, at)
  if (!outcome.ok || !outcome.batch) return { ok: false, message: outcome.message }
  saveBatches([...allBatches(), outcome.batch].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)))
  confirmPassedVersions(outcome.batch)
  return { ok: true, message: outcome.message, batch: outcome.batch }
}

export function supplementProjectionReview(
  batchId: string,
  inputs: { rowId: number; point: string; value: string }[],
): ActionResult & { batch?: ReviewBatch } {
  const batch = allBatches().find((item) => item.id === batchId)
  if (!batch) return { ok: false, message: `没有复核批次 ${batchId}` }
  const rows = listRows('projection')
  const entries: SupplementEntry[] = inputs.map((input) => {
    const row = rows.find((item) => Number(item.id) === Number(input.rowId))
    const version = batch.versions.find((item) => item.rowId === Number(input.rowId))
    return {
      rowId: Number(input.rowId),
      registration: String(row?.['登记编号'] ?? version?.registration ?? ''),
      version: String(row?.['生效版本'] ?? version?.version ?? ''),
      point: input.point,
      value: input.value,
    }
  })
  const outcome = supplementBatchReport(batch, rows, entries, nextReportId(batch), nowStamp())
  if (!outcome.ok || !outcome.batch) return { ok: false, message: outcome.message }
  replaceBatch(outcome.batch)
  confirmPassedVersions(outcome.batch)
  return { ok: true, message: outcome.message, batch: outcome.batch }
}

export function listReviewBatches(): ReviewBatch[] {
  return [...allBatches()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
}

export function batchForRow(rowId: number): ReviewBatch | null {
  return allBatches().find((batch) => batch.versions.some((version) => version.rowId === Number(rowId))) ?? null
}

/* -------- 共边定位成果交付 -------- */

function pointOf(version: ReviewVersionResult | null, name: string): ReviewPointResult | null {
  return version?.points.find((point) => point.point === name) ?? null
}

export function loadDeliveryBasis(): DeliveryBasis {
  const empty: DeliveryBasis = {
    ready: false,
    message: '',
    batchId: '',
    batchCreatedAt: '',
    batchComplete: false,
    west: null,
    east: null,
    westPoint: null,
    eastPoint: null,
    basisText: '',
  }
  const batch = pickDeliveryBasis(allBatches())
  if (batch) {
    const west = batch.versions.find((version) => version.grid === '西格网') ?? null
    const east = batch.versions.find((version) => version.grid === '东格网') ?? null
    const westPoint = pointOf(west, 'E26')
    const eastPoint = pointOf(east, 'E26')
    const basisText = describeDeliveryBasis(batch, westPoint!, eastPoint!, '西格网')
    return {
      ready: true,
      message: `复核批次 ${batch.id} 中西、东两侧 E26 均已复核通过，可交付单格网定位成果`,
      batchId: batch.id,
      batchCreatedAt: batch.createdAt,
      batchComplete: batch.complete,
      west,
      east,
      westPoint,
      eastPoint,
      basisText,
    }
  }
  const latest = listReviewBatches()[0] ?? null
  const west = latest?.versions.find((version) => version.grid === '西格网') ?? null
  const east = latest?.versions.find((version) => version.grid === '东格网') ?? null
  const westPoint = pointOf(west, 'E26')
  const eastPoint = pointOf(east, 'E26')
  const missingParts: string[] = []
  if (!west || !westPoint) missingParts.push('西格网 E26（本批未提交西格网版次）')
  else if (!westPoint.passed) missingParts.push(`西格网 ${west.registration} ${west.version} 的 E26`)
  if (!east || !eastPoint) missingParts.push('东格网 E26（本批未提交东格网版次）')
  else if (!eastPoint.passed) missingParts.push(`东格网 ${east.registration} ${east.version} 的 E26`)
  return {
    ...empty,
    batchId: latest?.id ?? '',
    batchCreatedAt: latest?.createdAt ?? '',
    batchComplete: latest?.complete ?? false,
    west,
    east,
    westPoint,
    eastPoint,
    message: missingParts.length
      ? `两侧 E26 尚未全部复核通过：缺 ${missingParts.join('、')}。东区自身的控制点已通过的，也不能借西版或已确认的旧版办结`
      : '尚无同时含西、东版 E26 结论的复核批次，不能交付定位成果',
  }
}

export function coordinateForGrid(basis: DeliveryBasis, grid: DeliveryGrid): number | null {
  const point = grid === '西格网' ? basis.westPoint : basis.eastPoint
  return point ? point.expected : null
}

/** 先落定交付口径（格网与成果坐标），台账待办可多次重开继续同一笔交付。 */
export function chooseDeliveryGrid(
  transformId: number,
  grid: DeliveryGrid,
): ActionResult & { coordinate?: number } {
  const meta = moduleMeta('transform')
  const rows = listRows('transform')
  const index = rows.findIndex((row) => Number(row.id) === Number(transformId))
  if (index < 0) return { ok: false, message: `没有找到编号为 ${transformId} 的坐标转换` }
  const row = rows[index]
  if (!isSharedEdgeRow(row)) {
    return { ok: false, message: '该坐标转换不是共边 E26 待办，按普通确认办理即可' }
  }
  if (String(row.status) === '已确认') {
    return { ok: false, message: `${row['登记编号']} 已确认，原单已交付成果，不再重复办理` }
  }
  const basis = loadDeliveryBasis()
  if (!basis.ready) return { ok: false, message: basis.message }
  const coordinate = coordinateForGrid(basis, grid)
  if (coordinate === null) return { ok: false, message: `${grid} 没有可交付的 E26 成果坐标` }
  saveDraft({
    transformId: Number(row.id),
    grid,
    batchId: basis.batchId,
    coordinate,
    at: nowStamp(),
  })
  return {
    ok: true,
    coordinate,
    message: `${row['登记编号']} 已选定${grid}口径，成果东坐标 ${coordinate.toFixed(3)} m，待交付`,
  }
}

/** 交付正式成果：只认选定口径下原复核批次里的数值。 */
export function confirmTransformDelivery(
  transformId: number,
  grid?: DeliveryGrid,
): ActionResult & { coordinate?: number } {
  const meta = moduleMeta('transform')
  const rows = listRows('transform')
  const index = rows.findIndex((row) => Number(row.id) === Number(transformId))
  if (index < 0) return { ok: false, message: `没有找到编号为 ${transformId} 的坐标转换` }
  const row = rows[index]
  if (!isSharedEdgeRow(row)) {
    return { ok: false, message: '该坐标转换不是共边 E26 待办，按普通确认办理即可' }
  }
  if (String(row.status) === '已确认') {
    return { ok: false, message: `${row['登记编号']} 已确认，原单已交付成果，不再重复办理` }
  }
  const basis = loadDeliveryBasis()
  if (!basis.ready) return { ok: false, message: basis.message }
  const draft = draftFor(Number(transformId))
  if (!draft) return { ok: false, message: '请先在该原待办上选定交付格网，再确认成果' }
  if (draft.batchId !== basis.batchId) {
    return { ok: false, message: '本单选定的复核批次已变化，请重新选定交付格网' }
  }
  if (grid && grid !== draft.grid) {
    return { ok: false, message: `本单已选定${draft.grid}口径，成果不能中途改口径` }
  }
  const coordinate = draft.coordinate
  const westVersion = basis.west!
  const eastVersion = basis.east!
  const versions = `${westVersion.registration} ${westVersion.version} / ${eastVersion.registration} ${eastVersion.version}`
  const basisText = describeDeliveryBasis(
    {
      ...allBatches().find((batch) => batch.id === basis.batchId)!,
      createdAt: basis.batchCreatedAt,
    },
    basis.westPoint!,
    basis.eastPoint!,
    draft.grid,
  )
  const coordinateText = coordinate.toFixed(3)
  const updated: EntryRow = {
    ...row,
    '目标坐标系': draft.grid,
    '交付格网': draft.grid,
    '成果东坐标': coordinateText,
    '复核批次': basis.batchId,
    '复核版次': versions,
    '复核依据': basisText,
    status: '已确认',
    pending: false,
    abnormal: false,
  }
  const next = [...rows]
  next[index] = updated
  saveRows('transform', next)
  saveDelivery({
    transformId: Number(row.id),
    grid: draft.grid,
    coordinate,
    batchId: basis.batchId,
    batchCreatedAt: basis.batchCreatedAt,
    versions,
    status: '已确认',
    at: nowStamp(),
  })
  return {
    ok: true,
    coordinate,
    message: `${row['登记编号']} 已交付${draft.grid}共边定位成果，E26 东坐标 ${coordinateText} m（复核批次 ${basis.batchId}，版次 ${versions}）`,
  }
}

export function loadDelivery(transformId: number) {
  return deliveryFor(transformId)
}
