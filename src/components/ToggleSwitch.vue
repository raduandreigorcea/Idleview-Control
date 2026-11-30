<template>
  <label class="setting-item">
    <span>{{ label }}</span>
    <span class="switch">
      <input
        type="checkbox"
        role="switch"
        :checked="modelValue"
        @change="$emit('update:modelValue', $event.target.checked)"
      >
      <span class="slider"></span>
    </span>
  </label>
</template>

<script setup>
defineProps({
  label: { type: String, required: true },
  modelValue: { type: Boolean, required: true }
})

defineEmits(['update:modelValue'])
</script>

<style scoped>
/* The whole row is the label, so tapping the text toggles too. */
.setting-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  min-height: var(--tap);
  box-sizing: border-box;
  padding: 0.85rem 0;
  border-bottom: 1px solid var(--line);
  cursor: pointer;
}

.setting-item:last-child {
  border-bottom: none;
}

.setting-item > span:first-child {
  font-weight: 500;
  color: var(--text);
}

.switch {
  position: relative;
  width: 48px;
  height: 28px;
  flex-shrink: 0;
}

.switch input {
  opacity: 0;
  width: 0;
  height: 0;
}

.slider {
  position: absolute;
  inset: 0;
  background-color: var(--switch-off);
  border-radius: 28px;
  transition: background-color 0.2s ease-out;
}

.slider::before {
  position: absolute;
  content: "";
  height: 22px;
  width: 22px;
  left: 3px;
  bottom: 3px;
  background-color: white;
  border-radius: 50%;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  transition: transform 0.2s ease-out;
}

input:checked + .slider {
  background-color: var(--accent);
}

input:focus-visible + .slider {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

input:checked + .slider::before {
  transform: translateX(20px);
}

/* Asked for less motion: the switch still changes colour and side, just at once. */
@media (prefers-reduced-motion: reduce) {
  .slider,
  .slider::before {
    transition: none;
  }
}
</style>
