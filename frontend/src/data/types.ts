/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
  /** 登记表单字段；缺省取全部业务字段。 */
  createFields?: string[]
  /** 台账检索字段；缺省取前三个业务字段。 */
  filterFields?: string[]
  /** 单页展示条数；大台账按页加载，避免一次渲染全部记录。 */
  pageSize?: number
  /** 是否在台账上提供批量复核。 */
  batchReview?: boolean
  /** 是否提供共边定位成果交付。 */
  delivery?: boolean
  /** 导出按钮上的清单名称。 */
  exportLabel?: string
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionResult = {
  ok: boolean
  message: string
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}

/** 单次报告对某个控制点的核验尝试；补交报告会追加，不覆盖已通过的记录。 */
export type ReviewAttempt = {
  reportId: string
  at: string
  actual: number | null
  passed: boolean
  note: string
}

/** 一个控制点在一批材料里的复核结论。 */
export type ReviewPointResult = {
  key: string
  point: string
  area: string
  grid: string
  expected: number
  attempts: ReviewAttempt[]
  passed: boolean
  actual: number | null
  reviewedAt: string
}

/** 一个版次在一批复核中的结果。 */
export type ReviewVersionResult = {
  rowId: number
  registration: string
  version: string
  projectionName: string
  grid: string
  points: ReviewPointResult[]
  status: '已通过' | '待补'
  reportIds: string[]
}

/** 原批仍未通过的点：必须写明版次与控制点。 */
export type ReviewMissing = {
  rowId: number
  registration: string
  version: string
  grid: string
  point: string
  area: string
  expected: number
  actual: number | null
  reason: string
}

/** 一次提交的报告，记录勾选的登记号、版次和实际核过的控制点。 */
export type ReviewReport = {
  id: string
  at: string
  kind: '初次' | '补交'
  selections: { registration: string; version: string; grid: string; points: string[] }[]
}

export type ReviewBatch = {
  id: string
  createdAt: string
  updatedAt: string
  versions: ReviewVersionResult[]
  complete: boolean
  missing: ReviewMissing[]
  reports: ReviewReport[]
}

/** 交付前从复核批次里取出的共边定位依据快照。 */
export type DeliveryBasis = {
  ready: boolean
  message: string
  batchId: string
  batchCreatedAt: string
  batchComplete: boolean
  west: ReviewVersionResult | null
  east: ReviewVersionResult | null
  westPoint: ReviewPointResult | null
  eastPoint: ReviewPointResult | null
  basisText: string
}

export type DeliveryGrid = '西格网' | '东格网'

export type ProjectionVersionRef = {
  rowId: number
  registration: string
  version: string
  grid: string
  projectionName: string
}
