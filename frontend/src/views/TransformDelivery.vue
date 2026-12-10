<template>
  <section class="delivery-panel" data-testid="delivery-panel">
    <header class="panel-head">
      <strong>共边 E26 定位成果交付</strong>
      <span class="panel-tip">复核依据取自原复核批次；两格网的 E26 核对值不同，交付时只落一份正式定位。</span>
    </header>
    <p v-if="targetLabel" class="basis-line" data-testid="delivery-target-label">当前原待办：{{ targetLabel }}</p>

    <div class="basis-grid">
      <div class="basis-card" :data-ready="basis.westPoint?.passed ? 'true' : 'false'">
        <span class="muted">西格网 E26</span>
        <strong>{{ basis.west ? `${basis.west.registration} ${basis.west.version}` : '未提交西版' }}</strong>
        <span>下发 {{ basis.westPoint ? basis.westPoint.expected.toFixed(3) : '—' }} m</span>
      </div>
      <div class="basis-card" :data-ready="basis.eastPoint?.passed ? 'true' : 'false'">
        <span class="muted">东格网 E26</span>
        <strong>{{ basis.east ? `${basis.east.registration} ${basis.east.version}` : '未提交东版' }}</strong>
        <span>下发 {{ basis.eastPoint ? basis.eastPoint.expected.toFixed(3) : '—' }} m</span>
      </div>
    </div>

    <p v-if="basis.batchId" class="basis-line" data-testid="delivery-basis-batch">
      复核批次 {{ basis.batchId }} · {{ basis.batchComplete ? '本批全部通过' : '本批仍有缺项' }}
      <span v-if="delivery" class="delivered-tag" data-testid="delivery-done">
        已交付 {{ delivery.grid }}成果 {{ delivery.coordinate.toFixed(3) }} m（{{ delivery.versions }}）
      </span>
    </p>
    <p v-if="!basis.ready" class="error-text" data-testid="delivery-basis-blocked">{{ basis.message }}</p>

    <div v-if="basis.ready" class="delivery-choices">
      <article
        v-for="option in options"
        :key="option.grid"
        class="delivery-option"
        :data-testid="`delivery-option-${option.grid}`"
      >
        <strong>{{ option.grid }}成果</strong>
        <span>交付东坐标 {{ option.coordinate.toFixed(3) }} m</span>
        <span class="muted">{{ option.note }}</span>
        <button
          class="btn"
          type="button"
          :data-testid="`delivery-choose-${option.grid}`"
          :disabled="draft?.grid === option.grid"
          @click="choose(option.grid)"
        >
          {{ draft?.grid === option.grid ? '已选定该口径' : `选定${option.grid}成果` }}
        </button>
      </article>
    </div>

    <div v-if="draft" class="draft-line" data-testid="delivery-draft">
      已选定 {{ draft.grid }} 口径，成果东坐标 {{ draft.coordinate.toFixed(3) }} m（复核批次 {{ draft.batchId }}）
      <button
        class="btn primary"
        type="button"
        data-testid="delivery-confirm"
        @click="confirmDraft"
      >
        确认记录并交付正式成果
      </button>
    </div>

    <p v-if="message" class="result-line" :class="messageOk ? 'ok-text' : 'error-text'" data-testid="delivery-message">
      {{ message }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import {
  chooseDeliveryGrid,
  confirmTransformDelivery,
  loadDelivery,
  loadDeliveryBasis,
} from '@/api/local-service'
import type { DeliveryGrid } from '@/data/types'
import { draftFor } from '@/data/review-store'

const draft = ref<ReturnType<typeof draftFor>>(null)

const emit = defineEmits<{ (event: 'delivered', message: string, transformId: number): void }>()

const basis = ref(loadDeliveryBasis())
const delivery = ref<ReturnType<typeof loadDelivery>>(null)
const message = ref('')
const messageOk = ref(false)

const options = computed(() => {
  const list: { grid: DeliveryGrid; coordinate: number; note: string }[] = []
  if (basis.value.westPoint?.passed) {
    list.push({
      grid: '西格网',
      coordinate: basis.value.westPoint.expected,
      note: '可先在旧测段落点',
    })
  }
  if (basis.value.eastPoint?.passed) {
    list.push({
      grid: '东格网',
      coordinate: basis.value.eastPoint.expected,
      note: '可先在东区底图落点',
    })
  }
  return list
})

function refresh() {
  basis.value = loadDeliveryBasis()
  delivery.value = loadDelivery(Number(activeId.value))
  const candidate = !delivery.value ? draftFor(Number(activeId.value)) : null
  draft.value = candidate && candidate.batchId === basis.value.batchId ? candidate : null
}

function choose(grid: DeliveryGrid) {
  message.value = ''
  const result = chooseDeliveryGrid(Number(activeId.value), grid)
  messageOk.value = result.ok
  message.value = result.message
  refresh()
}

function afterCommit(callback: () => void) {
  // 点击内只完成落盘；回执与页面刷新等浏览器空闲后再做，先让出主线程。
  const idle = (window as unknown as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback
  if (idle) idle(callback)
  else setTimeout(callback, 0)
}

function confirmDraft() {
  const result = confirmTransformDelivery(Number(activeId.value))
  const transformId = Number(activeId.value)
  afterCommit(() => {
    messageOk.value = result.ok
    message.value = result.message
    if (result.ok) emit('delivered', result.message, transformId)
    refresh()
  })
}

const activeId = ref<number>(0)
const targetLabel = ref('')

function setTarget(id: number, label = '') {
  activeId.value = id
  targetLabel.value = label
  message.value = ''
  refresh()
}

defineExpose({ setTarget, refresh })
</script>
