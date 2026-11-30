<template>
  <div class="setting-item">
    <span class="label" :id="id">{{ label }}</span>
    <div class="choices" role="radiogroup" :aria-labelledby="id">
      <button
        v-for="option in options"
        :key="option.value"
        type="button"
        role="radio"
        :aria-checked="option.value === modelValue"
        :class="{ selected: option.value === modelValue }"
        @click="$emit('update:modelValue', option.value)"
      >
        {{ option.label }}
      </button>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'

// A row of buttons rather than a dropdown: every option is visible and one tap away,
// which is what a phone in one hand wants.
const props = defineProps({
  label: { type: String, required: true },
  modelValue: { type: [String, Number], required: true },
  options: { type: Array, required: true }
})

defineEmits(['update:modelValue'])

const id = computed(() => `choice-${props.label.toLowerCase().replace(/\s+/g, '-')}`)
</script>

<style scoped>
.setting-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.5rem 1rem;
  padding: 0.85rem 0;
  border-bottom: 1px solid var(--line);
}

.setting-item:last-child {
  border-bottom: none;
}

.label {
  font-weight: 500;
  color: var(--text);
}

.choices {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  background: var(--soft);
  border-radius: 12px;
  padding: 3px;
  gap: 2px;
  min-width: 0;
}

button {
  border: none;
  background: transparent;
  padding: 0.5rem 0.8rem;
  border-radius: 9px;
  font-size: 0.95rem;
  color: var(--muted);
  cursor: pointer;
  min-height: var(--tap);
  min-width: var(--tap);
  white-space: nowrap;
  transition: background-color 0.15s ease-out, color 0.15s ease-out;
}

button.selected {
  background: var(--surface);
  color: var(--accent-text);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.15);
}

button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

/* On a phone the options go under their label and share the card's full width,
   breaking onto a second line rather than pushing the page off the screen. */
@media (max-width: 540px) {
  .setting-item {
    flex-direction: column;
    align-items: stretch;
  }

  button {
    flex: 1 1 auto;
    padding-inline: 0.6rem;
  }
}
</style>
