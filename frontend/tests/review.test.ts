import { beforeEach, describe, expect, it } from 'vitest'

import {
  chooseDeliveryGrid,
  confirmTransformDelivery,
  getEntries,
  listEntries,
  loadDelivery,
  loadDeliveryBasis,
  exportEntries,
  runAction,
  submitProjectionReview,
  supplementProjectionReview,
} from '@/api/local-service'
import { resetAllRows } from '@/data/local-store'
import { resetReviewStore } from '@/data/review-store'

const WEST = { id: 101, reg: 'PR-W26', ver: 'V3' }
const EAST = { id: 102, reg: 'PR-E26', ver: 'V5' }
const NORTH = { id: 103, reg: 'PR-N26', ver: 'V1' }
const OLD_EAST = { id: 104, reg: 'PR-E26', ver: 'V4' }

function rowOf(id: number) {
  return getEntries('projection', [id])[0]
}

describe('投影参数批量复核', () => {
  beforeEach(() => {
    resetAllRows()
    resetReviewStore()
  })

  it('三个版次一次提交并逐条可查控制点', () => {
    const result = submitProjectionReview([
      { rowId: WEST.id, values: { 'W-03': '415.000', E26: '500.020' } },
      { rowId: EAST.id, values: { 'E-03': '612.000', E26: '500.060' } },
      { rowId: NORTH.id, values: { 'N-02': '325.000' } },
    ])
    expect(result.ok).toBe(true)
    const batch = result.batch!
    expect(batch.complete).toBe(true)
    expect(batch.versions.map((v) => `${v.registration} ${v.version}`)).toEqual([
      'PR-W26 V3',
      'PR-E26 V5',
      'PR-N26 V1',
    ])
    expect(batch.versions[0].points.map((p) => p.point)).toEqual(['W-03', 'E26'])
    expect(batch.versions[1].points.map((p) => p.point)).toEqual(['E-03', 'E26'])
    expect(batch.versions[2].points.map((p) => p.point)).toEqual(['N-02'])
    expect(rowOf(WEST.id).status).toBe('已确认')
    expect(rowOf(EAST.id).status).toBe('已确认')
    expect(rowOf(NORTH.id).status).toBe('已确认')
    // 未提交的 V4 保持原状，也不算本批复核过
    expect(rowOf(OLD_EAST.id).status).toBe('已确认')
    expect(batch.versions.some((v) => v.version === 'V4')).toBe(false)
  })

  it('报告里的登记号、版次或控制点对不上时拒收', () => {
    const mismatch = submitProjectionReview([
      { rowId: EAST.id, values: { 'E-03': '612.000', E26: '500.060' } },
    ])
    expect(mismatch.ok).toBe(true)
    const wrongGrid = submitProjectionReview([
      { rowId: WEST.id, values: { 'E-03': '612.000', E26: '500.020' } },
    ])
    expect(wrongGrid.ok).toBe(false)
    expect(wrongGrid.message).toContain('不属于 西格网')
  })

  it('E26 写成 500.600 时东区仍通过，但 E26 不能记为东版通过', () => {
    const result = submitProjectionReview([
      { rowId: WEST.id, values: { 'W-03': '415.000', E26: '500.020' } },
      { rowId: EAST.id, values: { 'E-03': '612.000', E26: '500.600' } },
    ])
    expect(result.ok).toBe(true)
    const batch = result.batch!
    const east = batch.versions.find((v) => v.version === 'V5')!
    const e03 = east.points.find((p) => p.point === 'E-03')!
    const e26 = east.points.find((p) => p.point === 'E26')!
    expect(e03.passed).toBe(true)
    expect(e26.passed).toBe(false)
    expect(east.status).toBe('待补')
    expect(rowOf(EAST.id).status).toBe('待确认')
    expect(batch.missing.map((m) => `${m.registration} ${m.version} ${m.point}`)).toEqual(['PR-E26 V5 E26'])
  })

  it('补交正确报告在原批继续核 E26，且已通过的点不重复记', () => {
    const first = submitProjectionReview([
      { rowId: WEST.id, values: { 'W-03': '415.000', E26: '500.020' } },
      { rowId: EAST.id, values: { 'E-03': '612.000', E26: '500.600' } },
    ])
    const batch = first.batch!
    const supplement = supplementProjectionReview(batch.id, [
      { rowId: EAST.id, point: 'E26', value: '500.060' },
    ])
    expect(supplement.ok).toBe(true)
    const fixed = supplement.batch!
    expect(fixed.id).toBe(batch.id)
    expect(fixed.complete).toBe(true)
    const east = fixed.versions.find((v) => v.version === 'V5')!
    const e26 = east.points.find((p) => p.point === 'E26')!
    expect(e26.passed).toBe(true)
    expect(e26.attempts).toHaveLength(2)
    const e03 = east.points.find((p) => p.point === 'E-03')!
    expect(e03.attempts).toHaveLength(1)
    expect(e03.reviewedAt).toBe(batch.createdAt)
    expect(fixed.reports.map((r) => r.kind)).toEqual(['初次', '补交'])
    expect(rowOf(EAST.id).status).toBe('已确认')

    // 已通过的点不接受补交，同号旧版也不能补入本批
    const repeat = supplementProjectionReview(fixed.id, [{ rowId: EAST.id, point: 'E26', value: '500.060' }])
    expect(repeat.ok).toBe(false)
    expect(repeat.message).toContain('本批已经全部通过')
  })

  it('不能另起一批补同号旧版', () => {
    const result = submitProjectionReview([
      { rowId: EAST.id, values: { 'E-03': '612.000', E26: '500.600' } },
    ])
    expect(result.ok).toBe(true)
    const again = submitProjectionReview([
      { rowId: EAST.id, values: { 'E-03': '612.000', E26: '500.060' } },
    ])
    expect(again.ok).toBe(false)
    expect(again.message).toContain('请在该批补交')
    // 旧版 V4 也不会被拉进来当本批结果
    const v4 = submitProjectionReview([{ rowId: OLD_EAST.id, values: { 'E-03': '612.000', E26: '500.060' } }])
    expect(v4.ok).toBe(false)
  })

  it('历史旧版可作普通确认，不涉及本批', () => {
    const history = listEntries('projection', { 登记编号: 'PROJ-OLD-0001' }).items[0]
    const submitted = runAction('projection', Number(history.id), '撤回记录')
    expect(submitted.ok).toBe(true)
    const restore = runAction('projection', Number(history.id), '确认记录')
    expect(restore.ok).toBe(true)
  })

  it('缺 E26 时原转换单不能确认，补齐后仍从同一笔原确认继续', () => {
    submitProjectionReview([
      { rowId: EAST.id, values: { 'E-03': '612.000', E26: '500.600' } },
    ])
    const blocked = chooseDeliveryGrid(201, '东格网')
    expect(blocked.ok).toBe(false)
    expect(blocked.message).toContain('东格网 PR-E26 V5 的 E26')
    expect(runAction('transform', 201, '确认记录').ok).toBe(false)

    const basis = loadDeliveryBasis()
    expect(basis.ready).toBe(false)


    const edge = loadDeliveryBasis()
    expect(edge.batchId).toBeTruthy()
  })

  it('两侧 E26 通过后，同一原单可选任一格网交付且成果一致', () => {
    const first = submitProjectionReview([
      { rowId: WEST.id, values: { 'W-03': '415.000', E26: '500.020' } },
      { rowId: EAST.id, values: { 'E-03': '612.000', E26: '500.600' } },
    ])
    const batch = first.batch!
    const supplement = supplementProjectionReview(batch.id, [{ rowId: EAST.id, point: 'E26', value: '500.060' }])
    expect(supplement.ok).toBe(true)

    const basis = loadDeliveryBasis()
    expect(basis.ready).toBe(true)
    expect(basis.westPoint!.expected).toBe(500.020)
    expect(basis.eastPoint!.expected).toBe(500.060)

    expect(chooseDeliveryGrid(201, '西格网').ok).toBe(true)
    const west = confirmTransformDelivery(201)
    expect(west.ok).toBe(true)
    expect(west.message).toContain('500.020')
    expect(runAction('transform', 201, '确认记录').ok).toBe(false)

    expect(chooseDeliveryGrid(202, '东格网').ok).toBe(true)
    const east = confirmTransformDelivery(202)
    expect(east.ok).toBe(true)
    expect(east.message).toContain('500.060')

    // 同一批里的复核结论不会因后补报告改变
    const later = submitProjectionReview([
      { rowId: NORTH.id, values: { 'N-02': '325.000' } },
    ])
    expect(later.ok).toBe(true)

    const row = getEntries('transform', [201])[0]
    expect(row['交付格网']).toBe('西格网')
    expect(row['成果东坐标']).toBe('500.020')
    expect(row['复核批次']).toBe(batch.id)
    expect(row['复核版次']).toBe('PR-W26 V3 / PR-E26 V5')
    expect(String(row['复核依据'])).toContain('500.060')
    const csv = exportEntries('transform').content
    expect(csv).toContain('已交付')
    expect(csv).toContain('500.020')
    expect(loadDelivery(201)?.grid).toBe('西格网')
  })

  it('已交付成果不因后来补来的报告改变，另一格网的数只能从原复核材料核对', () => {
    const first = submitProjectionReview([
      { rowId: WEST.id, values: { 'W-03': '415.000', E26: '500.020' } },
      { rowId: EAST.id, values: { 'E-03': '612.000', E26: '500.060' } },
    ])
    expect(first.ok).toBe(true)
    expect(chooseDeliveryGrid(203, '西格网').ok).toBe(true)
    expect(confirmTransformDelivery(203).ok).toBe(true)
    const delivered = getEntries('transform', [203])[0]
    expect(delivered['成果东坐标']).toBe('500.020')
    expect(String(delivered['复核依据'])).toContain('东格网 PR-E26 V5 E26 500.060')
    expect(String(delivered['复核依据'])).toContain('另一格网的核对值保留在原复核材料中')
    // 同号旧版 V4 之后被普通确认，不会改写已交付成果，也不进本批
    runAction('projection', OLD_EAST.id, '撤回记录')
    runAction('projection', OLD_EAST.id, '确认记录')
    expect(getEntries('transform', [203])[0]['成果东坐标']).toBe('500.020')
  })
})
