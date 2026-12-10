<template>
  <section class="review-panel" data-testid="review-panel">
    <header class="panel-head">
      <strong>批量复核</strong>
      <span class="panel-tip">勾选本次收到的版次，按各版所属格网逐点填写本批下发的核对值，一次提交。</span>
    </header>

    <div class="select-toolbar">
      <button class="btn ghost" type="button" data-testid="review-select-new" @click="selectAllPending">
        勾选本批三个版次
      </button>
      <span class="select-count" data-testid="review-selected-count">已勾选 {{ selected.length }} 个版次</span>
    </div>

    <div v-if="selected.length" class="selection-list">
      <article
        v-for="item in selected"
        :key="item.rowId"
        class="selection-card"
        :data-testid="`review-selection-${item.registration}-${item.version}`"
      >
        <div class="selection-head">
          <strong>{{ item.grid }} · {{ item.registration }} {{ item.version }}</strong>
          <span class="muted">{{ item.projectionName }}</span>
        </div>
        <label v-for="point in item.points" :key="point.point" class="coordinate-field">
          <span>{{ point.point }}（{{ point.area }}）· 下发 {{ point.east.toFixed(3) }} m</span>
          <input
            v-model="values[item.rowId]![point.point]"
            :data-testid="`review-value-${item.registration}-${item.version}-${point.point}`"
            inputmode="decimal"
            placeholder="填写{{ point.point }}东坐标"
          />
        </label>
      </article>
    </div>
    <p v-else class="panel-empty" data-testid="review-no-selection">
      当前台账没有待复核的版次；已确认的旧版不参加本批，勾选后也不会被记为本批复核过。
    </p>

    <div class="page-actions">
      <button
        class="btn primary"
        type="button"
        data-testid="review-submit"
        :disabled="!selected.length || submitting"
        @click="submit"
      >
        {{ submitting ? '提交中…' : '提交本批试算报告' }}
      </button>
    </div>

    <div v-if="supplementTarget" class="supplement" data-testid="review-supplement">
      <h4>补交原批 {{ supplementTarget.id }} 所缺控制点</h4>
      <p class="muted">
        只接收原批仍缺的版次与点；已通过的记录不重复记入，同号旧版也不能补进本批。
      </p>
      <label
        v-for="missing in supplementTarget.missing"
        :key="`${missing.registration}-${missing.version}-${missing.point}`"
        class="coordinate-field"
      >
        <span>{{ missing.registration }} {{ missing.version }} 的 {{ missing.point }}（下发 {{ missing.expected.toFixed(3) }} m）</span>
        <input
          v-model="supplementValues[missing.rowId]"
          :data-testid="`review-supplement-value-${missing.registration}-${missing.version}-${missing.point}`"
          inputmode="decimal"
          placeholder="补交{{ missing.point }}东坐标"
        />
      </label>
      <div class="page-actions">
        <button class="btn" type="button" data-testid="review-supplement-submit" @click="submitSupplement">
          补交到原批
        </button>
      </div>
    </div>

    <p v-if="message" class="result-line" :class="messageOk ? 'ok-text' : 'error-text'" data-testid="review-message">
      {{ message }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import {
  listReviewBatches,
  moduleMeta,
  submitProjectionReview,
  supplementProjectionReview,
} from '@/api/local-service'
import type { EntryRow, ReviewBatch } from '@/data/types'
import { canJoinBatch, expectedPoints, gridOfRow } from '@/domain/projection-review'

const props = defineProps<{ rows: EntryRow[]; batches: ReviewBatch[]; selectedIds: number[] }>()
const emit = defineEmits<{ (event: 'changed'): void; (event: 'update:selectedIds', value: number[]): void }>()
const values = ref<Record<number, Record<string, string>>>({})
const supplementValues = ref<Record<number, string>>({})
const message = ref('')
const messageOk = ref(false)
const submitting = ref(false)

type Selection = {
  rowId: number
  registration: string
  version: string
  grid: string
  projectionName: string
  points: { key: string; point: string; area: string; east: number }[]
}

const inBatch = computed(() => {
  const ids = new Set<number>()
  for (const batch of props.batches) for (const version of batch.versions) ids.add(version.rowId)
  for (const row of props.rows) {
    const id = Number(row.id)
    const projectionBatch = props.batches.find((batch) => batch.versions.some((version) => version.rowId === id))
    if (projectionBatch) ids.add(id)
  }
  return ids
})

const selected = computed<Selection[]>(() =>
  props.selectedIds
    .map((id) => props.rows.find((row) => Number(row.id) === id))
    .filter((row): row is EntryRow => !!row)
    .filter((row) => !inBatch.value.has(Number(row.id)) && String(row.status) !== '已确认')
    .map(selectableRow)
    .filter((item): item is Selection => item !== null),
)

const supplementTarget = computed<ReviewBatch | null>(() => {
  const pending = props.batches.filter((batch) => !batch.complete && batch.missing.length)
  return pending.length ? pending[pending.length - 1] : null
})

function selectableRow(row: EntryRow): Selection | null {
  const grid = gridOfRow(row)
  if (!grid) return null
  return {
    rowId: Number(row.id),
    registration: String(row['登记编号'] ?? ''),
    version: String(row['生效版本'] ?? ''),
    grid,
    projectionName: String(row['投影名称'] ?? ''),
    points: expectedPoints(grid),
  }
}

function ensureValues(item: Selection) {
  if (!values.value[item.rowId]) {
    values.value[item.rowId] = Object.fromEntries(item.points.map((point) => [point.point, '']))
  }
}

function setChecked(ids: number[]) {
  emit('update:selectedIds', ids)
}

watch(
  selected,
  (items) => {
    for (const item of items) ensureValues(item)
    for (const id of Object.keys(values.value).map(Number)) {
      if (!items.some((item) => item.rowId === id)) delete values.value[id]
    }
  },
  { immediate: true, deep: false },
)

function selectAllPending() {
  const ids = props.rows
    .filter((row) => isBatchCandidate(row))
    .slice(0, 3)
    .map((row) => Number(row.id))
  setChecked([...new Set(ids)])
}

function isBatchCandidate(row: EntryRow) {
  const id = Number(row.id)
  if (inBatch.value.has(id)) return false
  if (String(row.status) === '已确认') return false
  const grid = gridOfRow(row)
  if (!grid) return false
  return canJoinBatch(String(row['登记编号'] ?? ''))
}

async function submit() {
  message.value = ''
  for (const item of selected.value) {
    const missing = item.points.filter((point) => !String(values.value[item.rowId]?.[point.point] ?? '').trim())
    if (missing.length) {
      messageOk.value = false
      message.value = `${item.registration} ${item.version} 缺少 ${missing.map((point) => point.point).join('、')} 的核对值`
      return
    }
  }
  submitting.value = true
  try {
    const selections = selected.value.map((item) => ({
      rowId: item.rowId,
      values: Object.fromEntries(item.points.map((point) => [point.point, values.value[item.rowId][point.point] ?? ''])),
    }))
    const result = submitProjectionReview(selections)
    messageOk.value = result.ok
    message.value = result.message
    if (result.ok) {
      emit('update:selectedIds', [])
      values.value = {}
      emit('changed')
    }
  } finally {
    submitting.value = false
  }
}

async function submitSupplement() {
  message.value = ''
  const target = supplementTarget.value
  if (!target) {
    message.value = '当前没有需要补交的原批缺项'
    return
  }
  const inputs = target.missing.map((missing) => ({
    rowId: missing.rowId,
    point: missing.point,
    value: String(supplementValues.value[missing.rowId] ?? ''),
  }))
  if (inputs.some((input) => !input.value.trim())) {
    messageOk.value = false
    message.value = '补交前请把原批所缺的控制点都填上核对值'
    return
  }
  const result = supplementProjectionReview(target.id, inputs)
  messageOk.value = result.ok
  message.value = result.message
  if (result.ok) {
    supplementValues.value = {}
    emit('changed')
  }
}

defineExpose({ selectAllPending, setChecked })
</script>
