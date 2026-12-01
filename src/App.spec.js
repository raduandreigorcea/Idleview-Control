import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import App from './App.vue'

// The panel talks to the Idleview app over fetch and SSE. Neither exists in jsdom, so
// both are stubbed and the responses are scripted per test.
const VALID_TOKEN = 'K7PMX2QD'

// The shape GET /api/settings returns.
const settingsPayload = () => ({
  units: { temperature_unit: 'celsius', time_format: '24h', date_format: 'dmy', wind_speed_unit: 'kmh', language: 'en' },
  display: {
    show_clock: true, show_date: true, show_weekday: true, show_location: true,
    show_temperature: true, show_sunrise_sunset: true,
    show_precipitation_cloudiness: true, show_humidity_wind: true
  },
  photos: { source: 'unsplash', refresh_interval: 30, enable_festive_queries: true },
  location: { mode: 'auto', name: '', latitude: null, longitude: null, country: null },
  system: { launch_at_login: false, keep_screen_on: true }
})

function installFetchStub() {
  const calls = []

  const stub = vi.fn(async (url, options = {}) => {
    calls.push({ url, options })
    const token = options.headers?.['X-Idleview-Token']

    if (url.includes('/api/auth/check')) {
      return token === VALID_TOKEN
        ? { ok: true, status: 200, json: async () => ({ ok: true }) }
        : { ok: false, status: 401, json: async () => ({ error: 'Missing or invalid control token' }) }
    }
    if (url.includes('/api/settings')) {
      return { ok: true, status: 200, json: async () => settingsPayload() }
    }
    if (url.includes('/api/photo/current')) {
      return { ok: true, status: 200, json: async () => null }
    }
    return { ok: true, status: 200, json: async () => ({}) }
  })

  globalThis.fetch = stub
  return { stub, calls }
}

const mountPaired = async () => {
  localStorage.setItem('idleviewControlToken', VALID_TOKEN)
  const context = installFetchStub()
  const wrapper = mount(App)
  await flushPromises()
  return { wrapper, ...context }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  // EventSource is not implemented in jsdom.
  globalThis.EventSource = class {
    close() {}
  }
})

describe('pairing gate', () => {
  it('shows the token prompt and no settings when unpaired', async () => {
    installFetchStub()

    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.text()).toContain('Pair with your screen')
    expect(wrapper.find('.pairing-form').exists()).toBe(true)

    // The whole settings surface must be absent, not merely hidden.
    expect(wrapper.find('main').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Temperature')
  })

  it('never asks the user for an Unsplash key', async () => {
    const { wrapper } = await mountPaired()

    // Photos come from the proxy, which holds the key server-side. A key the user has to
    // supply - or that the app could hold at all - is the thing this design removes.
    expect(wrapper.text()).not.toContain('Unsplash Access Key')
    expect(wrapper.find('input[type="password"]').exists()).toBe(false)
  })

  it('never even fetches settings while unpaired', async () => {
    const { calls } = installFetchStub()

    mount(App)
    await flushPromises()

    // The server would refuse anyway; asking first would only collect a 401.
    expect(calls.some(call => call.url.includes('/api/settings'))).toBe(false)
  })

  it('rejects a wrong token and stays on the prompt', async () => {
    installFetchStub()

    const wrapper = mount(App)
    await flushPromises()

    await wrapper.find('.pairing-input').setValue('WRONGTOK')
    await wrapper.find('.pairing-form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('main').exists()).toBe(false)
    expect(wrapper.text()).toContain('rejected')
    expect(localStorage.getItem('idleviewControlToken')).toBeNull()
  })

  it('reveals the settings once a valid token is entered', async () => {
    installFetchStub()

    const wrapper = mount(App)
    await flushPromises()
    expect(wrapper.find('main').exists()).toBe(false)

    await wrapper.find('.pairing-input').setValue(VALID_TOKEN)
    await wrapper.find('.pairing-form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('main').exists()).toBe(true)
    expect(wrapper.text()).toContain('Temperature')
    expect(wrapper.find('.pairing-form').exists()).toBe(false)
    expect(localStorage.getItem('idleviewControlToken')).toBe(VALID_TOKEN)
  })

  it('goes straight to the settings when a stored token is still good', async () => {
    localStorage.setItem('idleviewControlToken', VALID_TOKEN)
    installFetchStub()

    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('main').exists()).toBe(true)
    expect(wrapper.find('.pairing-form').exists()).toBe(false)
  })

  it('falls back to the prompt when a stored token has stopped working', async () => {
    localStorage.setItem('idleviewControlToken', 'STALETOK')
    const { calls } = installFetchStub()

    const wrapper = mount(App)
    await flushPromises()

    expect(wrapper.find('.pairing-form').exists()).toBe(true)
    expect(wrapper.find('main').exists()).toBe(false)
    expect(calls.some(call => call.url.includes('/api/settings'))).toBe(false)
  })

  it('lowercase input is accepted - the token is displayed in caps', async () => {
    installFetchStub()

    const wrapper = mount(App)
    await flushPromises()

    await wrapper.find('.pairing-input').setValue(VALID_TOKEN.toLowerCase())
    await wrapper.find('.pairing-form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('main').exists()).toBe(true)
  })
})

describe('pairing by QR code', () => {
  it('pairs from the #token in the link, then removes it from the address bar', async () => {
    history.replaceState(null, '', `/#token=${VALID_TOKEN.toLowerCase()}`)
    installFetchStub()

    // The token is read when the component module sets up, so mount afresh.
    vi.resetModules()
    const { default: FreshApp } = await import('./App.vue')
    const wrapper = mount(FreshApp)
    await flushPromises()

    expect(wrapper.find('main').exists()).toBe(true)
    expect(localStorage.getItem('idleviewControlToken')).toBe(VALID_TOKEN)
    expect(location.hash).toBe('')
  })

  it('falls back to the prompt when the QR code is out of date', async () => {
    history.replaceState(null, '', '/#token=OLDTOKEN')
    installFetchStub()

    vi.resetModules()
    const { default: FreshApp } = await import('./App.vue')
    const wrapper = mount(FreshApp)
    await flushPromises()

    expect(wrapper.find('.pairing-form').exists()).toBe(true)
    expect(wrapper.text()).toContain('out of date')
    expect(localStorage.getItem('idleviewControlToken')).toBeNull()
    expect(location.hash).toBe('')
  })
})

describe('writes carry the token', () => {
  it('sends the token and a client id on save', async () => {
    localStorage.setItem('idleviewControlToken', VALID_TOKEN)
    const { calls } = installFetchStub()

    const wrapper = mount(App)
    await flushPromises()

    // Toggling any setting queues the single debounced writer.
    vi.useFakeTimers()
    wrapper.vm.settings.display.show_clock = false
    await flushPromises()
    vi.advanceTimersByTime(400)
    vi.useRealTimers()
    await flushPromises()

    const write = calls.find(call => call.options?.method === 'PATCH')
    expect(write).toBeTruthy()
    expect(write.options.headers['X-Idleview-Token']).toBe(VALID_TOKEN)
    expect(write.options.headers['X-Idleview-Client']).toMatch(/^panel-/)

    // The body is the settings as the backend shapes them, with the change applied.
    const body = JSON.parse(write.options.body)
    expect(body.display.show_clock).toBe(false)
    expect(body.photos.refresh_interval).toBe(30)
  })

  it('does not save the state it just loaded', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { calls } = await mountPaired()
    vi.advanceTimersByTime(1000)
    vi.useRealTimers()
    await flushPromises()

    expect(calls.some(call => call.options?.method === 'PATCH')).toBe(false)
  })
})

describe('choices', () => {
  it('saves the option that was tapped', async () => {
    const { wrapper, calls } = await mountPaired()

    vi.useFakeTimers()
    const twelveHour = wrapper.findAll('button[role="radio"]').find(b => b.text() === '2:30 PM')
    await twelveHour.trigger('click')
    vi.advanceTimersByTime(400)
    vi.useRealTimers()
    await flushPromises()

    expect(twelveHour.attributes('aria-checked')).toBe('true')
    const body = JSON.parse(calls.find(call => call.options?.method === 'PATCH').options.body)
    expect(body.units.time_format).toBe('12h')
  })
})

describe('sections', () => {
  it('open and close natively, and start open', async () => {
    const { wrapper } = await mountPaired()

    const sections = wrapper.findAll('main details')
    expect(sections.map(s => s.find('summary').text())).toEqual([
      'Language and units', 'Location', 'Show on screen', 'Photos', 'Screen computer'
    ])
    expect(sections.every(s => s.element.open)).toBe(true)
  })

  it('remembers which sections were closed', async () => {
    const { wrapper } = await mountPaired()
    const units = wrapper.find('main details')
    units.element.open = false
    await units.trigger('toggle')
    expect(JSON.parse(localStorage.getItem('expandedSections')).units).toBe(false)
    wrapper.unmount()

    // Next visit: Units stays closed, the others open.
    const { wrapper: again } = await mountPaired()
    const sections = again.findAll('main details').map(d => d.element.open)
    expect(sections).toEqual([false, true, true, true, true])
  })

  it('has no way to ask the screen for a photo on demand', async () => {
    const { wrapper } = await mountPaired()
    expect(wrapper.text()).not.toMatch(/new photo now/i)
  })
})

describe('save confirmation', () => {
  it('says the screen is updated once a change is saved', async () => {
    const { wrapper } = await mountPaired()

    vi.useFakeTimers()
    wrapper.vm.settings.display.show_clock = false
    await flushPromises()
    vi.advanceTimersByTime(400)
    vi.useRealTimers()
    await flushPromises()

    const notice = wrapper.find('.notice')
    expect(notice.attributes('role')).toBe('status')
    expect(notice.text()).toContain('Saved')
    expect(notice.text()).toContain('screen is updated')
  })
})

describe('my photos', () => {
  const mountLocal = async (ids) => {
    localStorage.setItem('idleviewControlToken', VALID_TOKEN)
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:thumb')
    globalThis.URL.revokeObjectURL = vi.fn()
    const calls = []
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      calls.push({ url, options })
      if (url.includes('/api/auth/check')) return { ok: true, status: 200, json: async () => ({ ok: true }) }
      if (url.includes('/api/settings') && !options.method) {
        const settings = settingsPayload()
        settings.photos.source = 'local'
        return { ok: true, status: 200, json: async () => settings }
      }
      if (url.endsWith('/thumb')) return { ok: true, status: 200, blob: async () => new Blob(['x']) }
      if (url === '/api/photos' && !options.method) return { ok: true, status: 200, json: async () => ids }
      if (url === '/api/photos' && options.method === 'POST') return { ok: true, status: 200, json: async () => ({ id: 'ffffffffffffffff' }) }
      return { ok: true, status: 200, json: async () => null }
    })
    const wrapper = mount(App)
    await flushPromises()
    return { wrapper, calls }
  }

  it('says the screen stays dark rather than using Unsplash when there are none', async () => {
    const { wrapper } = await mountLocal([])
    expect(wrapper.text()).toContain('Unsplash is not')
    expect(wrapper.find('input[type="file"]').exists()).toBe(true)
    // Holiday photos are an Unsplash search; they do not apply here.
    expect(wrapper.text()).not.toContain('Holiday photos')
  })

  it('shows each photo, fetching thumbnails with the token', async () => {
    const { wrapper, calls } = await mountLocal(['0123456789abcdef', 'fedcba9876543210'])
    expect(wrapper.findAll('.grid img')).toHaveLength(2)

    const thumb = calls.find(call => call.url.endsWith('/thumb'))
    expect(thumb.options.headers['X-Idleview-Token']).toBe(VALID_TOKEN)
  })

  it('offers Next photo once there is more than one, and asks the screen with the token', async () => {
    const { wrapper: single } = await mountLocal(['0123456789abcdef'])
    expect(single.text()).not.toContain('Next photo')

    const { wrapper, calls } = await mountLocal(['0123456789abcdef', 'fedcba9876543210'])
    const next = wrapper.findAll('button').find(b => b.text() === 'Next photo')
    await next.trigger('click')
    await flushPromises()

    const request = calls.find(call => call.url === '/api/photos/next')
    expect(request.options.method).toBe('POST')
    expect(request.options.headers['X-Idleview-Token']).toBe(VALID_TOKEN)
  })

  it('uploads each chosen file as-is, with the token', async () => {
    const { wrapper, calls } = await mountLocal([])
    const file = new File(['jpeg bytes'], 'beach.jpg', { type: 'image/jpeg' })

    const input = wrapper.find('input[type="file"]')
    Object.defineProperty(input.element, 'files', { value: [file] })
    await input.trigger('change')
    await flushPromises()

    const upload = calls.find(call => call.options.method === 'POST')
    expect(upload.url).toBe('/api/photos')
    expect(upload.options.body).toBe(file)
    expect(upload.options.headers['Content-Type']).toBe('image/jpeg')
    expect(upload.options.headers['X-Idleview-Token']).toBe(VALID_TOKEN)
    expect(wrapper.find('.notice').text()).toContain('Photo added')
  })
})

describe('confirmation dialog', () => {
  // jsdom has <dialog> but not its modal methods.
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')) }
  })

  it('removes a photo only after Remove is pressed in the styled dialog', async () => {
    localStorage.setItem('idleviewControlToken', VALID_TOKEN)
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:thumb')
    globalThis.URL.revokeObjectURL = vi.fn()
    const calls = []
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      calls.push({ url, options })
      if (url.includes('/api/auth/check')) return { ok: true, status: 200, json: async () => ({ ok: true }) }
      if (url.includes('/api/settings')) {
        const settings = settingsPayload()
        settings.photos.source = 'local'
        return { ok: true, status: 200, json: async () => settings }
      }
      if (url.endsWith('/thumb')) return { ok: true, status: 200, blob: async () => new Blob(['x']) }
      if (url === '/api/photos') return { ok: true, status: 200, json: async () => ['0123456789abcdef'] }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })
    const wrapper = mount(App, { attachTo: document.body })
    await flushPromises()
    const deletes = () => calls.filter(call => call.options.method === 'DELETE')

    // Cancel: nothing is deleted.
    await wrapper.find('.remove').trigger('click')
    const dialog = wrapper.find('dialog.confirm')
    expect(dialog.element.open).toBe(true)
    expect(dialog.text()).toContain('Remove this photo')
    expect(dialog.find('img').attributes('src')).toBe('blob:thumb')
    await dialog.findAll('button').find(b => b.text() === 'Cancel').trigger('click')
    await flushPromises()
    expect(dialog.element.open).toBe(false)
    expect(deletes()).toHaveLength(0)

    // Remove: exactly one delete, of that photo.
    await wrapper.find('.remove').trigger('click')
    await dialog.findAll('button').find(b => b.text() === 'Remove').trigger('click')
    await flushPromises()
    expect(deletes().map(call => call.url)).toEqual(['/api/photos/0123456789abcdef'])
    wrapper.unmount()
  })
})

describe('reading needs the token too', () => {
  it('asks for the settings with the token', async () => {
    const { calls } = await mountPaired()
    const read = calls.find(call => call.url === '/api/settings' && !call.options.method)
    expect(read.options.headers['X-Idleview-Token']).toBe(VALID_TOKEN)
  })
})

describe('location', () => {
  it('saves a place picked from the search as the screen\'s location', async () => {
    const { wrapper, calls, stub } = await mountPaired()
    const fallback = stub.getMockImplementation()
    stub.mockImplementation(async (url, options = {}) => {
      if (url.startsWith('/api/places')) {
        calls.push({ url, options })
        return {
          ok: true, status: 200, json: async () => [
            { name: 'Cluj-Napoca', detail: 'Județul Cluj, România', latitude: 46.77, longitude: 23.6, country: 'RO' }
          ]
        }
      }
      return fallback(url, options)
    })

    await wrapper.find('.place-search input').setValue('Cluj')
    await wrapper.find('.place-search').trigger('submit')
    await flushPromises()
    const search = calls.find(call => call.url.startsWith('/api/places'))
    expect(search.url).toBe('/api/places?name=Cluj')
    expect(search.options.headers['X-Idleview-Token']).toBe(VALID_TOKEN)

    vi.useFakeTimers()
    await wrapper.find('.place').trigger('click')
    await flushPromises()
    vi.advanceTimersByTime(400)
    vi.useRealTimers()
    await flushPromises()

    const save = calls.find(call => call.options.method === 'PATCH')
    expect(JSON.parse(save.options.body).location).toEqual({
      mode: 'manual', name: 'Cluj-Napoca', latitude: 46.77, longitude: 23.6, country: 'RO'
    })
    expect(wrapper.text()).toContain('Showing the weather for Cluj-Napoca')
  })
})

describe('unpairing other devices', () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')) }
  })

  it('replaces the token after confirming, and keeps this device paired with the new one', async () => {
    const { wrapper, calls, stub } = await mountPaired()
    const fallback = stub.getMockImplementation()
    stub.mockImplementation(async (url, options = {}) => {
      if (url === '/api/auth/rotate') {
        calls.push({ url, options })
        return { ok: true, status: 200, json: async () => ({ token: 'NEWTOKEN' }) }
      }
      return fallback(url, options)
    })

    await wrapper.findAll('button').find(b => b.text() === 'Unpair all other devices').trigger('click')
    await wrapper.find('dialog.confirm').findAll('button').find(b => b.text() === 'Unpair others').trigger('click')
    await flushPromises()

    const rotate = calls.find(call => call.url === '/api/auth/rotate')
    expect(rotate.options.method).toBe('POST')
    expect(rotate.options.headers['X-Idleview-Token']).toBe(VALID_TOKEN)
    expect(localStorage.getItem('idleviewControlToken')).toBe('NEWTOKEN')
  })
})

describe('event stream', () => {
  it('re-reads everything once the stream comes back after a drop', async () => {
    const streams = []
    globalThis.EventSource = class {
      constructor() { streams.push(this) }
      close() {}
    }
    vi.useFakeTimers()
    const { calls } = await mountPaired()
    const reads = () => calls.filter(call => call.url === '/api/settings' && !call.options.method).length
    const before = reads()

    // The first connection opening is not a reconnect: nothing is re-read.
    streams[0].onopen()
    await flushPromises()
    expect(reads()).toBe(before)

    streams[0].onerror()
    vi.advanceTimersByTime(5000)
    streams[1].onopen()
    await flushPromises()
    vi.useRealTimers()
    expect(reads()).toBe(before + 1)
  })
})

describe('thumbnails', () => {
  it('fetches a big library a few at a time', async () => {
    localStorage.setItem('idleviewControlToken', VALID_TOKEN)
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:thumb')
    globalThis.URL.revokeObjectURL = vi.fn()
    const ids = Array.from({ length: 30 }, (_, i) => i.toString(16).padStart(16, '0'))
    let inFlight = 0
    let most = 0
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      if (url.includes('/api/auth/check')) return { ok: true, status: 200, json: async () => ({ ok: true }) }
      if (url.includes('/api/settings')) {
        const settings = settingsPayload()
        settings.photos.source = 'local'
        return { ok: true, status: 200, json: async () => settings }
      }
      if (url.endsWith('/thumb')) {
        inFlight++
        most = Math.max(most, inFlight)
        await new Promise(resolve => setTimeout(resolve, 1))
        inFlight--
        return { ok: true, status: 200, blob: async () => new Blob(['x']) }
      }
      if (url === '/api/photos') return { ok: true, status: 200, json: async () => ids }
      return { ok: true, status: 200, json: async () => null }
    })

    const wrapper = mount(App)
    await vi.waitFor(() => expect(wrapper.findAll('.grid img')).toHaveLength(30))
    expect(most).toBeLessThanOrEqual(6)
    expect(most).toBeGreaterThan(1)
  })
})

describe('updates', () => {
  const mountWithStatus = async (status) => {
    const context = await mountPaired()
    const fallback = context.stub.getMockImplementation()
    context.stub.mockImplementation(async (url, options = {}) => {
      if (url === '/api/status') return { ok: true, status: 200, json: async () => status }
      if (url === '/api/update/install') {
        context.calls.push({ url, options })
        return { ok: true, status: 202, json: async () => null }
      }
      return fallback(url, options)
    })
    await context.wrapper.vm.loadStatus()
    await flushPromises()
    return context
  }

  const update = { version: '1.2.0', url: 'https://github.com/raduandreigorcea/Idleview/releases/tag/v1.2.0' }

  it('installs a newer release from the panel where the screen can update itself', async () => {
    const { wrapper, calls } = await mountWithStatus({ version: '1.1.0', update, can_install_update: true })
    expect(wrapper.text()).toContain('Idleview 1.2.0 is out.')

    await wrapper.findAll('button').find(b => b.text() === 'Update now').trigger('click')
    await flushPromises()
    const install = calls.find(call => call.url === '/api/update/install')
    expect(install.options.method).toBe('POST')
    expect(install.options.headers['X-Idleview-Token']).toBe(VALID_TOKEN)
  })

  it('links to the release where it cannot (Linux packages)', async () => {
    const { wrapper } = await mountWithStatus({ version: '1.1.0', update, can_install_update: false })
    expect(wrapper.findAll('button').some(b => b.text() === 'Update now')).toBe(false)
    expect(wrapper.find('.update a').attributes('href')).toBe(update.url)
  })

  it('puts the offer at the top of the panel, before the settings', async () => {
    const { wrapper } = await mountWithStatus({ version: '1.1.0', update, can_install_update: true })
    expect(wrapper.find('main').element.firstElementChild.classList.contains('update')).toBe(true)
  })

  it('hides a version put off for later, but offers the next one', async () => {
    const { wrapper } = await mountWithStatus({ version: '1.1.0', update, can_install_update: true })
    await wrapper.findAll('button').find(b => b.text() === 'Later').trigger('click')
    expect(wrapper.find('.update').exists()).toBe(false)

    const next = { version: '1.3.0', url: update.url.replace('1.2.0', '1.3.0') }
    wrapper.vm.status = { version: '1.1.0', update: next, can_install_update: true }
    await flushPromises()
    expect(wrapper.text()).toContain('Idleview 1.3.0 is out.')
  })

  it('offers the release page once an install has failed', async () => {
    const { wrapper } = await mountWithStatus({ version: '1.1.0', update, can_install_update: true })
    expect(wrapper.find('.update a').exists()).toBe(false)
    wrapper.vm.updateProgress({ stage: 'failed', error: 'no password' })
    await flushPromises()
    expect(wrapper.find('.update a').attributes('href')).toBe(update.url)
  })
})
