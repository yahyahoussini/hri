// @vitest-environment jsdom
//
// Scanning with the camera on the real till, with a stand-in camera: the button, one article shown = one line, the
// pause while a window is open, a refused camera, and the camera going off by itself.
import { beforeAll, describe, expect, it } from 'vitest'
import { CameraError, cameraTools } from '../src/lib/camera'
import { savePrefs } from '../src/lib/devices/prefs'
import { check, closeDialogs, dialogs, enterAs, fireEvent, mountApp, open, screen, settle, sleep, tx, waitFor, watchPage } from './ui_helpers'

watchPage()
const SUGAR = '6111000000014'
let inSight: string[] = []
let live = 0
let refuse = false
const button = () => document.querySelector<HTMLButtonElement>('[data-camera-button]')
const panel = () => document.querySelector<HTMLElement>('[data-camera-panel]')
const lines = () => [...document.querySelectorAll('main ul.divide-y > li')].map((li) => li.textContent ?? '')
const qty = () => document.querySelector<HTMLInputElement>('main ul.divide-y > li input')?.value
const show = async (codes: string[], ms = 400) => { inSight = codes; await sleep(ms) }

describe('the camera on the till', () => {
  beforeAll(async () => {
    Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: async () => {} })
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { configurable: true, writable: true, value: null })
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => {}, enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'a', label: 'Webcam' }], addEventListener: () => {}, removeEventListener: () => {} } })
    cameraTools.open = async () => {
      if (refuse) throw new CameraError('refused')
      live++
      let on = true
      const track = { stop: () => { if (on) live--; on = false }, getCapabilities: () => ({}), getSettings: () => ({ deviceId: 'a' }) }
      return { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream
    }
    cameraTools.reader = async () => async () => inSight
    mountApp()
    await enterAs('caissier')
    await open('till')
  }, 180_000)

  it('opens beside the ticket, and one article shown adds one line', async () => {
    await waitFor(() => expect(button()).not.toBeNull())
    fireEvent.click(button()!)
    await waitFor(() => expect(panel()?.dataset.cameraPanel).toBe('live'))
    expect(live).toBe(1)
    expect(dialogs()).toHaveLength(0)                                  // not a dialog: the till stays in use
    await show([SUGAR], 700)
    await waitFor(() => expect(lines()).toHaveLength(1))
    expect(lines()[0]).toContain('Sucre pain 2 kg')
    expect(qty()).toBe('1')                                            // held up, it counts once
    await show([], 1100)
    await show([SUGAR], 500)
    await waitFor(() => expect(qty()).toBe('2'))
    expect(document.querySelector('[data-camera-read]')?.textContent).toContain(SUGAR)
    await show([])
    check('till with the camera')
  })

  it('reads nothing while a window is open', async () => {
    fireEvent.keyDown(document.body, { key: 'F9' })
    await waitFor(() => expect(dialogs().length).toBeGreaterThan(0))
    await waitFor(() => expect(panel()!.textContent).toContain(tx('cam.paused')))
    await show([SUGAR], 1500)
    await show([], 200)
    await closeDialogs()
    expect(qty()).toBe('2')
  })

  it('goes off when it is closed, and when the screen no longer scans', async () => {
    fireEvent.click(button()!)
    await waitFor(() => expect(panel()).toBeNull())
    expect(live).toBe(0)
    fireEvent.click(button()!)
    await waitFor(() => expect(live).toBe(1))
    await open('tickets').catch(() => open('customers'))
    await waitFor(() => expect(panel()).toBeNull(), { timeout: 3000 })
    expect(live).toBe(0)
  })

  it('says what to do when the camera is refused, and leaves with the switch', async () => {
    await open('till')
    refuse = true
    await waitFor(() => expect(button()).not.toBeNull())
    fireEvent.click(button()!)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(tx('cam.err_refused')))
    refuse = false
    fireEvent.click(screen.getByRole('button', { name: tx('cam.retry') }))
    await waitFor(() => expect(panel()?.dataset.cameraPanel).toBe('live'))
    fireEvent.click(button()!)
    savePrefs({ cameraScan: false })
    await waitFor(() => expect(button()).toBeNull())
    savePrefs({ cameraScan: true })
    await settle()
  })
})
