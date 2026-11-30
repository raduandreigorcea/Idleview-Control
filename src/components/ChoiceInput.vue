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

/* The options read as words; the chosen one is underlined, like a choice made in ink. */
.choices {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  column-gap: 1.1rem;
  min-width: 0;
}

button {
  border: none;
  background: transparent;
  padding: 0.5rem 0;
  font-size: 1rem;
  font-weight: 500;
  color: var(--muted);
  cursor: pointer;
  min-height: var(--tap);
  min-width: 2rem;
  white-space: nowrap;
  transition: color 0.15s ease-out, box-shadow 0.15s ease-out;
}

button:hover {
  color: var(--ink);
}

button.selected {
  color: var(--accent-text);
  box-shadow: inset 0 -2px 0 var(--accent);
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

  .choices {
    justify-content: flex-start;
  }
}
</style>
