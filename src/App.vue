<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import ChoiceInput from './components/ChoiceInput.vue'
import ToggleSwitch from './components/ToggleSwitch.vue'
import { pickLanguage, translator } from './i18n.js'

// The panel speaks the language of the phone holding it (src/i18n.js).
const language = pickLanguage()
const t = translator(language)
document.documentElement.lang = language

// Relative URLs: in production the panel is served by the Idleview app itself; in
// development the Vite proxy in vite.config.js forwards /api to the app on port 8737.

// Everything but the current photo needs the control token shown on the Idleview
// screen, so an unpaired panel shows nothing but the pairing prompt.
const TOKEN_KEY = 'idleviewControlToken'
const token = ref(localStorage.getItem(TOKEN_KEY) || '')
const tokenInput = ref('')
const needsToken = ref(false)
const tokenError = ref('')

// Identifies this panel, so it can skip the broadcast of its own change instead of
// reloading in a loop - while still picking up another panel's.
const clientId = (() => {
  const existing = sessionStorage.getItem('idleviewClientId')
  if (existing) return existing
  const fresh = `panel-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`
  sessionStorage.setItem('idleviewClientId', fresh)
  return fresh
})()

// The same shape the backend stores, so saving is just sending it back.
const settings = ref(null)

const isLoading = ref(true)
const connectionError = ref(false)
// The bar pinned to the bottom of the screen, so it is seen wherever the page is
// scrolled: { text, kind: 'ok' | 'error' }.
const notice = ref(null)
const photo = ref(null)
const backgroundRef = ref(null)

// The user's own photos: [{ id, thumb }], thumb being a blob URL (the thumbnails need
// the token, so they cannot be plain <img src> URLs).
const library = ref([])
const uploading = ref('')

// What the screen reports about itself: version, a newer release, where it is.
const status = ref(null)

// The place search for the screen's location.
const placeQuery = ref('')
const places = ref(null)
const searchingPlaces = ref(false)

// Which sections are open, remembered per browser. Same key the panel used before, so
// a saved preference carries over. Missing sections start open.
const SECTIONS_KEY = 'expandedSections'
const openSections = ref((() => {
  try {
    return JSON.parse(localStorage.getItem(SECTIONS_KEY)) || {}
  } catch {
    return {}
  }
})())
const isOpen = (key) => openSections.value[key] !== false
const rememberSection = (key, event) => {
  openSections.value = { ...openSections.value, [key]: event.target.open }
  try {
    localStorage.setItem(SECTIONS_KEY, JSON.stringify(openSections.value))
  } catch {
    // Private mode or storage blocked: the section still opens and closes.
  }
}

// The confirmation dialog. A native <dialog> rather than confirm(), which cannot be
// styled: showModal() still gives focus trapping, Escape to cancel and a backdrop.
const dialogRef = ref(null)
const dialog = ref({ text: '', action: '', image: '' })
let resolveDialog = null

const confirmWith = (text, action, image = '') => new Promise(resolve => {
  dialog.value = { text, action, image }
  resolveDialog = resolve
  dialogRef.value.showModal()
})

// Every way out - the buttons, Escape, a tap on the backdrop - lands here once.
const answer = (value) => {
  const resolve = resolveDialog
  resolveDialog = null
  if (dialogRef.value?.open) dialogRef.value.close()
  resolve?.(value)
}

let applyingServerState = false
let saveTimer = null
let noticeTimer = null
let backgroundBlobUrl = null

const temperatureOptions = [
  { value: 'celsius', label: '°C' },
  { value: 'fahrenheit', label: '°F' }
]
const timeOptions = [
  { value: '24h', label: '14:30' },
  { value: '12h', label: '2:30 PM' }
]
// Shown as examples of what the screen will print, not as DD/MM/YYYY codes - so in the
// screen's language, the way core/src/i18n.rs abbreviates April.
const APRIL = { en: 'Apr', ro: 'apr.', de: 'Apr.', fr: 'avr.', es: 'abr' }
const dateOptions = computed(() => {
  const screen = settings.value?.units.language
  const april = APRIL[screen] || APRIL.en
  return [
    { value: 'dmy', label: `${screen === 'de' ? '26.' : '26'} ${april}` },
    { value: 'mdy', label: `${april} 26` },
    { value: 'ymd', label: `2026 ${april}` }
  ]
})
const windOptions = [
  { value: 'kmh', label: 'km/h' },
  { value: 'mph', label: 'mph' },
  { value: 'ms', label: 'm/s' }
]
const sourceOptions = [
  { value: 'unsplash', label: 'Unsplash' },
  { value: 'local', label: t('my_photos') }
]
// Each language in its own words, so it can be found by someone who reads only that one.
const languageOptions = [
  { value: 'en', label: 'English' },
  { value: 'ro', label: 'Română' },
  { value: 'de', label: 'Deutsch' },
  { value: 'fr', label: 'Français' },
  { value: 'es', label: 'Español' }
]
const intervalOptions = [
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
  { value: 60, label: '1 h' },
  { value: 120, label: '2 h' }
]

const showToggles = [
  'show_clock', 'show_weekday', 'show_date', 'show_location', 'show_temperature',
  'show_sunrise_sunset', 'show_precipitation_cloudiness', 'show_humidity_wind'
].map(key => ({ key, label: t(key) }))

const notify = (text, kind = 'ok') => {
  notice.value = { text, kind }
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { notice.value = null }, kind === 'error' ? 6000 : 2500)
}

const loadSettings = async () => {
  try {
    connectionError.value = false
    const response = await authedFetch('/api/settings')

    applyingServerState = true
    settings.value = await response.json()
    // Let the watcher see the new values land before it may fire again, otherwise
    // applying server state would immediately queue a save of that same state.
    await nextTick()
    loadStatus()
  } catch (error) {
    // A rejected token has already sent the panel back to pairing.
    if (error.message !== 'unauthorized') {
      console.error('Error loading settings:', error)
      connectionError.value = true
    }
  } finally {
    applyingServerState = false
    isLoading.value = false
  }
}

const loadStatus = async () => {
  try {
    status.value = await (await authedFetch('/api/status')).json()
  } catch (error) {
    // Only extra information: the settings work without it.
    if (error.message !== 'unauthorized') console.error('Error loading the status:', error)
  }
}

const loadPhoto = async () => {
  try {
    const response = await fetch('/api/photo/current')
    if (!response.ok) return
    const current = await response.json()
    if (!current?.url) {
      photo.value = null
      if (backgroundRef.value) backgroundRef.value.style.backgroundImage = ''
      return
    }

    // One of the user's own photos is served by this server behind the token.
    let url = current.url
    if (url.startsWith('/api/')) {
      if (!token.value) return
      const blob = await (await authedFetch(url)).blob()
      if (backgroundBlobUrl) URL.revokeObjectURL(backgroundBlobUrl)
      url = backgroundBlobUrl = URL.createObjectURL(blob)
    }

    // Preload before swapping, so the background never flashes blank.
    const img = new Image()
    img.onload = () => {
      photo.value = current
      if (backgroundRef.value) backgroundRef.value.style.backgroundImage = `url("${url}")`
    }
    img.src = url
  } catch (error) {
    console.error('Error loading the current photo:', error)
  }
}

// A rejected token sends the user back to pairing rather than showing a vague error.
const authedFetch = async (path, options = {}) => {
  const response = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Idleview-Token': token.value,
      'X-Idleview-Client': clientId,
      ...options.headers
    }
  })

  if (response.status === 401) {
    needsToken.value = true
    tokenError.value = t('token_rejected')
    throw new Error('unauthorized')
  }
  if (response.status === 413) throw new Error(t('photo_too_large'))
  if (!response.ok) {
    // The server explains itself ("not an image", "library is full") - show that.
    const body = await response.json().catch(() => null)
    throw new Error(body?.error || `Request failed: ${response.status}`)
  }
  return response
}

// A successful save means the screen has already redrawn with it: the server wakes the
// screen before it answers.
const saveSettings = async () => {
  try {
    await authedFetch('/api/settings', { method: 'PATCH', body: JSON.stringify(settings.value) })
    notify(t('saved'))
  } catch (error) {
    if (error.message === 'unauthorized') return
    console.error('Error saving settings:', error)
    notify(t('save_failed'), 'error')
  }
}

// Every change saves itself; there is no Save button to forget.
watch(settings, () => {
  if (applyingServerState || !settings.value) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveSettings, 300)
}, { deep: true })

const resetSettings = async () => {
  if (!(await confirmWith(t('reset_confirm'), t('reset')))) return
  try {
    await authedFetch('/api/settings/reset', { method: 'POST' })
    await loadSettings()
    notify(t('reset_done'))
  } catch (error) {
    if (error.message !== 'unauthorized') notify(t('reset_failed'), 'error')
  }
}

// ===== The user's own photos =====

// Run `task` over `items` with at most `limit` in flight. A library of 200 photos would
// otherwise ask a small screen computer for 200 thumbnails at once.
const mapLimited = async (items, limit, task) => {
  const results = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await task(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

const THUMBNAILS_AT_ONCE = 6

const loadLibrary = async () => {
  if (needsToken.value || !token.value) return
  try {
    const ids = await (await authedFetch('/api/photos')).json()
    // Keep thumbnails already fetched; fetch only new ones, free the removed ones.
    const known = new Map(library.value.map(item => [item.id, item.thumb]))
    const items = await mapLimited(ids, THUMBNAILS_AT_ONCE, async id => {
      if (known.has(id)) return { id, thumb: known.get(id) }
      const blob = await (await authedFetch(`/api/photos/${id}/thumb`)).blob()
      return { id, thumb: URL.createObjectURL(blob) }
    })
    known.forEach((thumb, id) => { if (!ids.includes(id)) URL.revokeObjectURL(thumb) })
    library.value = items
  } catch (error) {
    if (error.message !== 'unauthorized') console.error('Error loading your photos:', error)
  }
}

// The screen keeps photos at 2560 px on the long edge at most (src-tauri/src/library.rs).
const MAX_EDGE = 2560

// Phones take 12-50 MP photos. Shrinking one here, before it crosses the Wi-Fi, sends a
// fraction of the bytes and spares a small screen computer the decoding. The server
// still checks and re-encodes everything, so this is only a courtesy: anything that
// goes wrong (an old browser, an odd file) sends the original instead.
const shrinkForUpload = async (file) => {
  if (typeof createImageBitmap !== 'function') return file
  try {
    // 'from-image' turns the picture upright by its EXIF orientation, which the
    // re-encoded copy no longer carries.
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = MAX_EDGE / Math.max(bitmap.width, bitmap.height)
    if (scale >= 1) {
      bitmap.close()
      return file
    }
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92))
    return blob || file
  } catch {
    return file
  }
}

// One request per file, so a big batch shows progress and one bad file does not sink
// the rest.
const addPhotos = async (event) => {
  const files = [...event.target.files]
  event.target.value = ''
  let added = 0

  for (const [index, file] of files.entries()) {
    uploading.value = t('adding', { index: index + 1, count: files.length })
    try {
      const body = await shrinkForUpload(file)
      await authedFetch('/api/photos', {
        method: 'POST',
        body,
        headers: { 'Content-Type': body.type || 'application/octet-stream' }
      })
      added++
    } catch (error) {
      if (error.message === 'unauthorized') break
      notify(`${file.name}: ${error.message}`, 'error')
    }
  }

  uploading.value = ''
  await loadLibrary()
  if (added) notify(added === 1 ? t('photo_added') : t('photos_added', { count: added }))
}

const removePhoto = async (item) => {
  if (!(await confirmWith(t('remove_photo_confirm'), t('remove'), item.thumb))) return
  const id = item.id
  try {
    await authedFetch(`/api/photos/${id}`, { method: 'DELETE' })
    await loadLibrary()
    notify(t('photo_removed'))
  } catch (error) {
    if (error.message !== 'unauthorized') notify(t('remove_failed'), 'error')
  }
}

const nextPhoto = async () => {
  try {
    await authedFetch('/api/photos/next', { method: 'POST' })
    notify(t('next_photo_shown'))
  } catch (error) {
    if (error.message !== 'unauthorized') notify(error.message, 'error')
  }
}

watch(() => settings.value?.photos.source, (source) => {
  if (source === 'local') loadLibrary()
})

// ===== Where the screen is =====

const searchPlaces = async () => {
  const name = placeQuery.value.trim()
  if (name.length < 2) return
  searchingPlaces.value = true
  try {
    places.value = await (await authedFetch(`/api/places?name=${encodeURIComponent(name)}`)).json()
  } catch (error) {
    if (error.message !== 'unauthorized') notify(error.message, 'error')
  } finally {
    searchingPlaces.value = false
  }
}

const choosePlace = (place) => {
  settings.value.location = {
    mode: 'manual',
    name: place.name,
    latitude: place.latitude,
    longitude: place.longitude,
    country: place.country
  }
  places.value = null
  placeQuery.value = ''
}

// The chosen place is kept, so switching back to it later needs no new search.
const findLocationAutomatically = () => {
  settings.value.location.mode = 'auto'
}

// ===== Pairing =====

// For a lost phone: a new token unpairs every device but this one.
const unpairOthers = async () => {
  const sure = await confirmWith(t('unpair_others_confirm'), t('unpair_others_action'))
  if (!sure) return
  try {
    const { token: fresh } = await (await authedFetch('/api/auth/rotate', { method: 'POST' })).json()
    token.value = fresh
    localStorage.setItem(TOKEN_KEY, fresh)
    notify(t('unpaired_others'))
  } catch (error) {
    if (error.message !== 'unauthorized') notify(t('action_failed'), 'error')
  }
}

// ===== Updates =====

// Set from the moment an install is asked for until it fails (success restarts the
// screen, and with it this panel's connection).
const updating = ref(false)
// Once an install has failed, the release page is offered as well.
const updateFailed = ref(false)

// "Later" hides one version on this phone; the next release is offered again.
const POSTPONED_KEY = 'idleview_update_postponed'
const postponed = ref(localStorage.getItem(POSTPONED_KEY) || '')
const offeredUpdate = computed(() => {
  const update = status.value?.update
  return update && (updating.value || update.version !== postponed.value) ? update : null
})
const postponeUpdate = () => {
  postponed.value = status.value.update.version
  localStorage.setItem(POSTPONED_KEY, postponed.value)
}

const installUpdate = async () => {
  updating.value = true
  try {
    await authedFetch('/api/update/install', { method: 'POST' })
    notify(t('update_downloading'))
  } catch (error) {
    updating.value = false
    updateFailed.value = true
    if (error.message !== 'unauthorized') notify(t('update_failed', { error: error.message }), 'error')
  }
}

// The stages the screen reports while it updates itself (`update-progress` events).
const updateProgress = (data) => {
  if (data.stage === 'failed') {
    updating.value = false
    updateFailed.value = true
    notify(t('update_failed', { error: data.error || '' }), 'error')
  } else if (data.stage === 'installing') {
    notify(t('update_installing'))
  } else if (data.stage === 'restarting') {
    notify(t('update_restarting'))
  }
}

const checkToken = async (candidate) => {
  const response = await fetch('/api/auth/check', { headers: { 'X-Idleview-Token': candidate } })
  return response.ok
}

// Check the typed token before storing it, so a typo is caught here and not on the
// next change.
const submitToken = async () => {
  const candidate = tokenInput.value.trim().toUpperCase()
  if (!candidate) return

  try {
    if (!(await checkToken(candidate))) {
      tokenError.value = t('token_rejected')
      return
    }
    token.value = candidate
    localStorage.setItem(TOKEN_KEY, candidate)
    tokenInput.value = ''
    tokenError.value = ''
    needsToken.value = false
    await loadSettings()
  } catch (error) {
    console.error('Error verifying token:', error)
    tokenError.value = t('could_not_reach')
  }
}

const unpair = () => {
  localStorage.removeItem(TOKEN_KEY)
  token.value = ''
  settings.value = null
  needsToken.value = true
  tokenError.value = ''
}

// Pair first, then load: the server refuses settings without the token, and asking
// first would only collect a 401.
// Opened by scanning the screen's QR code: the token is in the fragment (#token=...),
// which browsers never send to the server. Take it, then wipe it from the address bar
// and the history entry so it is not left lying around.
const tokenFromLink = (() => {
  const fromLink = new URLSearchParams(location.hash.slice(1)).get('token')
  if (fromLink) history.replaceState(null, '', location.pathname + location.search)
  return fromLink?.trim().toUpperCase() || ''
})()

const start = async () => {
  isLoading.value = true
  connectionError.value = false
  try {
    if (tokenFromLink && tokenFromLink !== token.value) {
      if (await checkToken(tokenFromLink)) {
        token.value = tokenFromLink
        localStorage.setItem(TOKEN_KEY, tokenFromLink)
      } else {
        tokenError.value = t('qr_outdated')
      }
    }
    if (token.value && (await checkToken(token.value))) {
      needsToken.value = false
      await loadSettings()
      return
    }
    needsToken.value = true
  } catch (error) {
    console.error('Could not reach Idleview:', error)
    connectionError.value = true
  }
  isLoading.value = false
}

let events = null
// Set while the event stream is down. Whatever changed meanwhile (the screen restarted,
// another panel saved) was never heard, so it is re-read once the stream is back.
let reconnecting = false

const resync = () => {
  loadPhoto()
  loadStatus()
  if (needsToken.value || !token.value) return
  loadSettings()
  loadLibrary()
}

const listen = () => {
  events = new EventSource('/api/events')
  events.onopen = () => {
    if (!reconnecting) return
    reconnecting = false
    resync()
  }
  events.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data)
      if (data.type === 'photo-updated') {
        loadPhoto()
      } else if (data.type === 'photos-updated') {
        loadLibrary()
      } else if (data.type === 'update-progress') {
        updateProgress(data)
      } else if (data.type === 'update-found' && status.value) {
        // The screen found a release after this panel loaded its status.
        status.value = { ...status.value, update: data.update }
      } else if (data.type === 'settings-updated' && !needsToken.value && data.origin !== clientId) {
        loadSettings()
      }
    } catch (error) {
      console.error('Bad event from Idleview:', error)
    }
  }
  events.onerror = () => {
    events.close()
    reconnecting = true
    setTimeout(listen, 5000)
  }
}

// Coming back to the panel (a phone unlocked, a tab switched to) asks again, so a
// release found meanwhile is offered without a reload.
const onVisible = () => {
  if (document.visibilityState === 'visible' && token.value && !needsToken.value) loadStatus()
}

onMounted(() => {
  start()
  loadPhoto()
  listen()
  document.addEventListener('visibilitychange', onVisible)
})

onBeforeUnmount(() => {
  clearTimeout(saveTimer)
  clearTimeout(noticeTimer)
  events?.close()
  document.removeEventListener('visibilitychange', onVisible)
})
</script>

<template>
  <div class="background" ref="backgroundRef"></div>
  <div class="container">
    <header>
      <h1>Idleview</h1>
    </header>

    <div v-if="isLoading" class="card state">{{ t('connecting') }}</div>

    <div v-else-if="connectionError" class="card state">
      <p class="error">{{ t('cant_reach') }}</p>
      <p>{{ t('same_wifi') }}</p>
      <button class="btn btn-primary" @click="start">{{ t('try_again') }}</button>
    </div>

    <section v-else-if="needsToken" class="card pairing-panel">
      <h2>{{ t('pair_title') }}</h2>
      <p>{{ t('pair_intro') }}</p>
      <form class="pairing-form" @submit.prevent="submitToken">
        <input
          v-model="tokenInput"
          class="pairing-input"
          :placeholder="t('token_example')"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          :aria-label="t('token_label')"
        />
        <button type="submit" class="btn btn-primary" :disabled="!tokenInput.trim()">{{ t('pair') }}</button>
      </form>
      <p v-if="tokenError" class="error">{{ tokenError }}</p>
    </section>

    <main v-else-if="settings">
      <!-- A newer release: the screen installs it once someone here accepts. -->
      <section v-if="offeredUpdate" class="update" role="status">
        <p class="update-title">{{ t('update_out', { version: offeredUpdate.version }) }}</p>
        <p class="update-hint">{{ updating ? t('update_downloading') : t('update_hint') }}</p>
        <div class="update-actions">
          <button
            v-if="status.can_install_update"
            type="button"
            class="btn btn-primary"
            :disabled="updating"
            @click="installUpdate"
          >
            {{ t('install_update') }}
          </button>
          <a
            v-if="!status.can_install_update || updateFailed"
            :href="offeredUpdate.url"
            target="_blank"
            rel="noopener"
          >{{ t('get_it') }}</a>
          <button v-if="!updating" type="button" class="btn later" @click="postponeUpdate">{{ t('update_later') }}</button>
        </div>
      </section>

      <details class="card" :open="isOpen('units')" @toggle="rememberSection('units', $event)">
        <summary><h2>{{ t('section_units') }}</h2></summary>
        <ChoiceInput :label="t('screen_language')" v-model="settings.units.language" :options="languageOptions" />
        <ChoiceInput :label="t('temperature')" v-model="settings.units.temperature_unit" :options="temperatureOptions" />
        <ChoiceInput :label="t('clock')" v-model="settings.units.time_format" :options="timeOptions" />
        <ChoiceInput :label="t('date')" v-model="settings.units.date_format" :options="dateOptions" />
        <ChoiceInput :label="t('wind')" v-model="settings.units.wind_speed_unit" :options="windOptions" />
      </details>

      <details class="card" :open="isOpen('location')" @toggle="rememberSection('location', $event)">
        <summary><h2>{{ t('section_location') }}</h2></summary>
        <p v-if="settings.location.mode === 'manual'" class="hint location-now">
          {{ t('location_manual') }} <strong>{{ settings.location.name }}</strong>
        </p>
        <template v-else>
          <p class="hint location-now">
            {{ t('location_auto') }} <strong>{{ status?.location || '…' }}</strong>
          </p>
          <p class="hint">{{ t('location_auto_hint') }}</p>
        </template>
        <form class="place-search" @submit.prevent="searchPlaces">
          <input
            v-model="placeQuery"
            class="text-input"
            :placeholder="t('search_city')"
            :aria-label="t('search_city')"
            autocomplete="off"
          />
          <button type="submit" class="btn btn-primary" :disabled="placeQuery.trim().length < 2 || searchingPlaces">
            {{ searchingPlaces ? t('searching') : t('search') }}
          </button>
        </form>
        <ul v-if="places" class="places">
          <li v-if="!places.length" class="hint">{{ t('no_place') }}</li>
          <li v-for="place in places" :key="`${place.latitude},${place.longitude}`">
            <button type="button" class="place" @click="choosePlace(place)">
              <strong>{{ place.name }}</strong>
              <span v-if="place.detail">{{ place.detail }}</span>
            </button>
          </li>
        </ul>
        <button
          v-if="settings.location.mode === 'manual'"
          type="button"
          class="btn next"
          @click="findLocationAutomatically"
        >
          {{ t('find_automatically') }}
        </button>
      </details>

      <details class="card" :open="isOpen('display')" @toggle="rememberSection('display', $event)">
        <summary><h2>{{ t('section_display') }}</h2></summary>
        <ToggleSwitch
          v-for="toggle in showToggles"
          :key="toggle.key"
          :label="toggle.label"
          v-model="settings.display[toggle.key]"
        />
      </details>

      <details class="card" :open="isOpen('photos')" @toggle="rememberSection('photos', $event)">
        <summary><h2>{{ t('section_photos') }}</h2></summary>
        <ChoiceInput :label="t('photos_from')" v-model="settings.photos.source" :options="sourceOptions" />

        <div v-if="settings.photos.source === 'local'" class="library">
          <p v-if="!library.length" class="hint">{{ t('no_photos') }}</p>
          <div v-else class="grid">
            <figure v-for="item in library" :key="item.id">
              <img :src="item.thumb" alt="" />
              <button type="button" class="remove" :aria-label="t('remove_this_photo')" @click="removePhoto(item)">×</button>
            </figure>
          </div>
          <div class="library-actions">
            <button v-if="library.length > 1" type="button" class="btn next" @click="nextPhoto">
              {{ t('next_photo') }}
            </button>
            <label class="btn btn-primary add" :class="{ busy: uploading }">
              {{ uploading || t('add_photos') }}
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden
                :disabled="!!uploading" @change="addPhotos" />
            </label>
          </div>
        </div>

        <ChoiceInput :label="t('photo_every')" v-model="settings.photos.refresh_interval" :options="intervalOptions" />
        <ToggleSwitch
          v-if="settings.photos.source !== 'local'"
          :label="t('holiday_photos')"
          v-model="settings.photos.enable_festive_queries"
        />
      </details>

      <details class="card" :open="isOpen('system')" @toggle="rememberSection('system', $event)">
        <summary><h2>{{ t('section_system') }}</h2></summary>
        <ToggleSwitch :label="t('keep_screen_on')" v-model="settings.system.keep_screen_on" />
        <ToggleSwitch :label="t('launch_at_login')" v-model="settings.system.launch_at_login" />
        <p v-if="status && !status.launch_at_login_supported" class="hint">{{ t('launch_at_login_dev') }}</p>
      </details>

      <footer>
        <p v-if="photo?.author" class="credit">
          {{ t('credit_by') }} <a :href="photo.author_url" target="_blank" rel="noopener">{{ photo.author }}</a> {{ t('credit_on') }}
        </p>
        <div class="footer-actions">
          <button class="btn" @click="resetSettings">{{ t('reset_defaults') }}</button>
          <button class="btn unpair" @click="unpair">{{ t('unpair_this') }}</button>
          <button class="btn unpair" @click="unpairOthers">{{ t('unpair_others') }}</button>
        </div>
        <p v-if="status?.version" class="version">{{ t('version', { version: status.version }) }}</p>
      </footer>
    </main>
  </div>
  <div class="notice" :class="notice?.kind" role="status" aria-live="polite" v-show="notice">
    {{ notice?.text }}
  </div>
  <dialog ref="dialogRef" class="confirm" @close="answer(false)" @click.self="answer(false)">
    <img v-if="dialog.image" :src="dialog.image" alt="" class="confirm-image" />
    <p>{{ dialog.text }}</p>
    <div class="confirm-actions">
      <button type="button" class="btn" @click="answer(false)">{{ t('cancel') }}</button>
      <button type="button" class="btn btn-danger" @click="answer(true)">{{ dialog.action }}</button>
    </div>
  </dialog>
</template>

<style scoped>
.location-now {
  margin-top: 0.5rem;
}

.place-search {
  display: flex;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-bottom: 0.75rem;
}

.text-input {
  flex: 1;
  min-width: 10rem;
  padding: 0.7rem 1rem;
  font-size: 1rem;
  border: 2px solid var(--field-line);
  border-radius: 10px;
  background: var(--surface);
  color: var(--text);
}

.text-input:focus {
  outline: none;
  border-color: var(--accent);
}

.place-search .btn {
  /* Beside the field when there is room; the whole width when it wraps under it. */
  flex: 1 0 auto;
  max-width: 100%;
}

@media (min-width: 541px) {
  .place-search .btn {
    flex: 0 0 auto;
  }
}

.places {
  list-style: none;
  padding: 0;
  margin: 0 0 0.75rem;
}

.place {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.1rem;
  width: 100%;
  min-height: 44px;
  padding: 0.6rem 0.75rem;
  border: none;
  border-bottom: 1px solid var(--line);
  background: none;
  text-align: left;
  font: inherit;
  color: var(--ink);
  cursor: pointer;
}

.place:hover,
.place:focus-visible {
  background: var(--soft);
}

.place span {
  font-size: 0.85rem;
  color: var(--muted);
}

/* The offer of a new release: the first thing on the panel until it is taken or put off. */
.update {
  background: var(--surface);
  color: var(--ink);
  border-radius: 14px;
  padding: 1.25rem;
  margin-bottom: 1.5rem;
  box-shadow: 0 1px 0 var(--line);
}

.update p {
  margin: 0;
}

.update-title {
  font-family: var(--serif);
  font-size: 1.6rem;
  line-height: 1.15;
}

.update .update-hint {
  color: var(--muted);
  margin-top: 0.35rem;
}

.update-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem 1.25rem;
  margin-top: 1rem;
}

.update-actions a {
  color: var(--ink);
}

.update-actions .later {
  background: transparent;
  color: var(--muted);
  padding-inline: 0;
}

footer .version {
  margin: 1rem auto 0;
  font-size: 0.8rem;
}

/* The photo on the screen right now, as a band at the top that fades into the paper. */
.background {
  position: absolute;
  inset: 0 0 auto;
  height: 13rem;
  background: var(--ink) center / cover;
  -webkit-mask-image: linear-gradient(to bottom, #000 45%, transparent);
  mask-image: linear-gradient(to bottom, #000 45%, transparent);
  z-index: -1;
}

header {
  color: var(--on-photo);
  padding-top: 2.5rem;
  margin-bottom: 4rem;
}

h1 {
  font-family: var(--serif);
  font-weight: 400;
  font-size: 3rem;
  line-height: 1;
  letter-spacing: -0.01em;
  margin: 0;
  color: var(--on-photo);
  text-shadow: 0 1px 12px rgba(0, 0, 0, 0.45);
}

.notice {
  position: fixed;
  left: 50%;
  bottom: max(1rem, env(safe-area-inset-bottom));
  transform: translateX(-50%);
  /* A fixed box at left: 50% only gets the other half of the screen to grow into, so
     it wrapped at half width. max-content lets it take the text's width, up to the
     screen's. */
  width: max-content;
  max-width: calc(100vw - 2rem);
  box-sizing: border-box;
  padding: 0.75rem 1.25rem;
  border-radius: 999px;
  background: var(--success);
  color: #fff;
  font-weight: 500;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
  z-index: 10;
}

.notice.error {
  background: var(--danger);
  border-radius: 12px;
}

.confirm {
  border: none;
  background: var(--surface);
  border-radius: 16px;
  padding: 1.25rem;
  width: min(22rem, calc(100vw - 2rem));
  box-sizing: border-box;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
  text-align: center;
  color: var(--ink);
}

.confirm::backdrop {
  background: rgba(10, 20, 30, 0.55);
  backdrop-filter: blur(3px);
}

.confirm[open] {
  animation: pop 0.15s ease-out;
}

@keyframes pop {
  from { opacity: 0; transform: scale(0.96); }
  to { opacity: 1; transform: scale(1); }
}

.confirm-image {
  width: 100%;
  max-height: 12rem;
  object-fit: cover;
  border-radius: 10px;
}

.confirm p {
  font-size: 1.05rem;
  font-weight: 500;
  margin: 0.75rem 0 1.25rem;
}

.confirm-actions {
  display: flex;
  gap: 0.75rem;
}

.confirm-actions .btn {
  flex: 1;
  min-width: 0;
  min-height: 44px;
}

.confirm-actions .btn:not(.btn-danger) {
  background: var(--soft-strong);
  color: var(--text);
}

.library {
  padding: 0.5rem 0 0.75rem;
  border-bottom: 1px solid var(--line);
}

.hint {
  color: var(--muted);
  text-wrap: pretty;
  margin: 0.25rem 0 0.75rem;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
  gap: 0.5rem;
  margin-bottom: 0.75rem;
}

.grid figure {
  position: relative;
  margin: 0;
  aspect-ratio: 1;
}

.grid img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 8px;
}

.remove {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.6);
  color: white;
  font-size: 1.2rem;
  line-height: 1;
  cursor: pointer;
}

.library-actions {
  display: flex;
  gap: 0.75rem;
}

.library-actions .btn {
  box-sizing: border-box;
  min-width: 0;
}

.next {
  background: var(--soft-strong);
  color: var(--text);
}

.add.busy {
  opacity: 0.7;
  pointer-events: none;
}

/* Sections sit on the paper, split by a rule; no boxes. */
.card {
  border-top: 1px solid var(--line);
  padding: 0.75rem 0 0.5rem;
}

.card.state,
.card.pairing-panel {
  border-top: none;
  background: var(--surface);
  border-radius: 14px;
  padding: 1.25rem;
}

/* Native open/close: works with keyboard and screen readers, no script needed. */
summary {
  cursor: pointer;
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.25rem 0;
}

summary::-webkit-details-marker {
  display: none;
}

summary::after {
  content: '';
  width: 0.55rem;
  height: 0.55rem;
  border-right: 2px solid var(--chevron);
  border-bottom: 2px solid var(--chevron);
  transform: rotate(45deg);
  transition: transform 0.2s ease-out;
  margin-right: 0.25rem;
}

details[open] > summary::after {
  transform: rotate(-135deg);
}

@media (prefers-reduced-motion: reduce) {
  summary::after {
    transition: none;
  }

  .confirm[open] {
    animation: none;
  }
}

summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 4px;
  border-radius: 4px;
}

summary h2 {
  display: inline;
}

.card h2 {
  font-family: var(--serif);
  font-style: italic;
  font-weight: 400;
  font-size: 1.6rem;
  margin: 0.25rem 0;
  color: var(--ink);
}

.state {
  text-align: center;
  padding: 2rem 1.25rem;
}

.error {
  color: var(--danger);
}

.pairing-form {
  display: flex;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.pairing-input {
  flex: 1;
  min-width: 10rem;
  padding: 0.75rem 1rem;
  font-size: 1.2rem;
  font-family: monospace;
  letter-spacing: 0.15em;
  text-transform: uppercase;
  border: 2px solid var(--field-line);
  border-radius: 10px;
  background: var(--paper);
  color: var(--text);
}

.pairing-input:focus {
  outline: none;
  border-color: var(--accent);
}

.pairing-form .btn {
  flex: 0 0 auto;
  min-width: 6rem;
}

.btn:disabled {
  opacity: 0.6;
  cursor: default;
  transform: none;
}

footer {
  margin-top: 1.5rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--line);
  color: var(--muted);
}

.credit,
.version {
  font-size: 0.9rem;
  margin: 0 0 1rem;
  color: var(--muted);
}

/* A bigger tap area around the photographer's name, without moving the text. */
.credit a {
  color: var(--ink);
  display: inline-block;
  padding: 0.7rem 0.2rem;
  margin: -0.7rem 0;
  text-underline-offset: 0.15em;
}

.footer-actions {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.75rem;
}

@media (min-width: 600px) {
  .footer-actions {
    grid-template-columns: repeat(3, 1fr);
  }
}

.footer-actions .btn {
  background: var(--soft-strong);
  color: var(--text);
}

.footer-actions .btn:hover {
  background: var(--soft);
}

/* Unpairing locks a phone out until it scans the code again: set apart from Reset. */
.footer-actions .btn.unpair {
  color: var(--danger);
}
</style>
