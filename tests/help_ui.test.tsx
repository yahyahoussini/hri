// @vitest-environment jsdom
//
// The help button and its panel, on their own: the steps alone, under a plain "Aide", when a screen has no
// video, the video in Darija first when it has, the other languages one tap away, a broken or offline file
// that leaves the steps in place, YouTube opened in a new page (or played inside only when allowed), the
// switch that hides the buttons on a computer, Escape closing the panel only, Arabic right to left, and the
// till's hint shown once per computer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { savePrefs } from '../src/lib/devices/prefs'
import { forgetHintRun, forgetManifest } from '../src/lib/help/videos'
import { I18nProvider, translate } from '../src/lib/i18n'
import { SessionContext, type Session } from '../src/lib/session'
import type { Lang } from '../src/lib/types'
import { HelpButton, TillHelpHint } from '../src/ui/Help'
import { Modal } from '../src/ui/kit'

const tr = (lang: Lang, key: string, vars?: Record<string, string | number>) => translate(lang, key, vars)!

function session(role: 'owner' | 'gerant' | 'caissier'): Session {
  return {
    ctx: { user_id: 'u1', email: null, profile: null, is_platform_admin: false, memberships: [], invitations: [] } as unknown as Session['ctx'],
    m: { role, org_id: 'o1', org_name: 'Hri Test' } as unknown as Session['m'],
    org: 'o1', name: 'Test', can: () => true, has: () => true, register: null, reload: async () => {}, go: () => {}, signOut: () => {}, demoUsers: null, mode: 'local',
  }
}

function show(node: ReactNode, opts: { lang?: Lang; role?: 'owner' | 'gerant' | 'caissier' } = {}) {
  localStorage.setItem('hri.lang', opts.lang ?? 'fr')
  return render(<I18nProvider><SessionContext.Provider value={session(opts.role ?? 'caissier')}>{node}</SessionContext.Provider></I18nProvider>)
}

/** The site's manifest, as the shop's server would answer. */
function site(manifest: unknown) {
  const f = vi.fn(async (url: URL | string) => (String(url).endsWith('videos/videos.json')
    ? new Response(JSON.stringify(manifest), { headers: { 'Content-Type': 'application/json' } })
    : new Response('', { status: 404 })))
  vi.stubGlobal('fetch', f)
  return f
}

const panel = () => document.querySelector<HTMLElement>('[data-help-panel]')
const openHelp = async (id: string) => {
  fireEvent.click(document.querySelector(`[data-help="${id}"]`)!)
  await waitFor(() => expect(panel()?.querySelector('.animate-spin')).toBeFalsy())
  return panel()!
}

beforeEach(() => {
  localStorage.clear()
  forgetManifest()
  forgetHintRun()
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve()) as any
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('the help panel', () => {
  it('shows the written steps alone, with no promise of a video, when the screen has none', async () => {
    site({ videos: [{ id: 'till', lang: 'darija', file: 'till.darija.mp4' }] })
    show(<HelpButton id="till.pay" />)
    const button = screen.getByRole('button', { name: tr('fr', 'help.open', { title: tr('fr', 'help.till.pay.title') }) })
    expect(button.textContent).toBe(tr('fr', 'help.guide'))
    const p = await openHelp('till.pay')
    expect(button.textContent).toBe(tr('fr', 'help.guide'))
    expect(p.getAttribute('role')).toBe('dialog')
    expect(within(p).getByRole('heading', { level: 2 }).textContent).toBe(tr('fr', 'help.till.pay.title'))
    expect(p.querySelector('video')).toBeNull()
    expect(p.textContent).not.toMatch(/vidéo/i)
    const steps = [...p.querySelectorAll('[data-help-steps] li')].map((li) => li.textContent)
    expect(steps).toEqual([1, 2, 3, 4, 5].map((n) => `${n}${tr('fr', `help.till.pay.s${n}`)}`))
    fireEvent.click(within(p).getAllByRole('button', { name: tr('fr', 'help.close') })[1])
    expect(panel()).toBeNull()
  })

  it('plays the Darija video first, with its length, and offers the other languages', async () => {
    site({ videos: [
      { id: 'till.pay', lang: 'fr', file: 'till.pay.fr.mp4', seconds: 70 },
      { id: 'till.pay', lang: 'darija', file: 'till.pay.darija.mp4', seconds: 62, title: 'خلّص الزبون' },
      { id: 'till.pay', lang: 'es', file: 'till.pay.es.mp4' },
    ] })
    show(<HelpButton id="till.pay" />)
    const p = await openHelp('till.pay')
    expect(document.querySelector('[data-help]')!.textContent).toBe(tr('fr', 'help.video'))
    expect(p.querySelector('[data-video-lang]')?.textContent).toBe(tr('fr', 'help.lang.darija'))
    expect(within(p).getByRole('heading', { level: 2 }).textContent).toBe('خلّص الزبون')
    expect(p.textContent).toContain(tr('fr', 'help.length', { time: '1:02' }))
    const video = p.querySelector('video')!
    expect(video.getAttribute('preload')).toBe('none')                     // nothing downloaded before the tap
    expect(video.getAttribute('lang')).toBe('ar-MA')
    expect(video.querySelector('source')?.getAttribute('src')).toBe('videos/till.pay.darija.mp4')
    expect(video.hasAttribute('controls')).toBe(false)
    fireEvent.click(within(p).getByRole('button', { name: tr('fr', 'help.play') }))
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1)
    expect(p.querySelector('video')!.hasAttribute('controls')).toBe(true)
    // The steps stay under the video.
    expect(p.querySelectorAll('[data-help-steps] li')).toHaveLength(5)
    // The French one, one tap away ("es" was not a language the manifest may use).
    const others = within(p).getByText(tr('fr', 'help.also_in')).parentElement!
    expect([...others.querySelectorAll('button')].map((b) => b.textContent)).toEqual([tr('fr', 'help.lang.fr')])
    fireEvent.click(within(others).getByText(tr('fr', 'help.lang.fr')))
    expect(p.querySelector('video source')?.getAttribute('src')).toBe('videos/till.pay.fr.mp4')
    expect(p.textContent).toContain(tr('fr', 'help.length', { time: '1:10' }))
  })

  it('falls back to the reader’s language, then French, when there is no Darija', async () => {
    site({ videos: [{ id: 'till', lang: 'fr', file: 'till.fr.mp4' }, { id: 'till', lang: 'en', file: 'till.en.mp4' }] })
    show(<HelpButton id="till" />, { lang: 'en' })
    let p = await openHelp('till')
    expect(p.querySelector('video source')?.getAttribute('src')).toBe('videos/till.en.mp4')
    cleanup()
    show(<HelpButton id="till" />, { lang: 'ar' })
    p = await openHelp('till')
    expect(p.querySelector('video source')?.getAttribute('src')).toBe('videos/till.fr.mp4')
  })

  it('says so in one line when the file does not open (no internet, never played), and keeps the steps', async () => {
    site({ videos: [{ id: 'till.close', lang: 'darija', file: 'till.close.darija.mp4' }] })
    show(<HelpButton id="till.close" />)
    const p = await openHelp('till.close')
    fireEvent.error(p.querySelector('video source')!)
    expect(p.querySelector('video')).toBeNull()
    expect(p.textContent).toContain(tr('fr', 'help.failed'))
    expect(p.querySelectorAll('[data-help-steps] li')).toHaveLength(5)
  })

  it('shows the steps alone when the manifest is missing, broken or the network is down', async () => {
    for (const fetch of [
      vi.fn(async () => new Response('', { status: 404 })),
      vi.fn(async () => new Response('{ "videos": [ broken')),
      vi.fn(async () => { throw new TypeError('offline') }),
    ]) {
      forgetManifest()
      vi.stubGlobal('fetch', fetch)
      show(<HelpButton id="stock.count" />)
      const p = await openHelp('stock.count')
      expect(p.querySelector('video, iframe, a')).toBeNull()
      expect(p.querySelectorAll('[data-help-steps] li')).toHaveLength(5)
      cleanup()
    }
  })

  it('opens a YouTube video in a new page, and plays it inside only from youtube-nocookie.com when allowed', async () => {
    site({ videos: [{ id: 'customers', lang: 'darija', url: 'https://youtu.be/AbCdEfGhIjK' }] })
    show(<HelpButton id="customers" />)
    let p = await openHelp('customers')
    const link = p.querySelector<HTMLAnchorElement>('a[data-help-link]')!
    expect(link.href).toBe('https://www.youtube.com/watch?v=AbCdEfGhIjK')
    expect(link.target).toBe('_blank')
    expect(link.rel).toBe('noopener noreferrer')
    expect(p.querySelector('iframe')).toBeNull()
    cleanup()
    forgetManifest()
    site({ youtubeEmbed: true, videos: [{ id: 'customers', lang: 'darija', url: 'https://www.youtube.com/watch?v=AbCdEfGhIjK' }] })
    show(<HelpButton id="customers" />)
    p = await openHelp('customers')
    expect(p.querySelector('iframe')).toBeNull()                          // nothing from YouTube before the tap
    fireEvent.click(within(p).getByRole('button', { name: tr('fr', 'help.play') }))
    const frame = p.querySelector('iframe')!
    expect(new URL(frame.src).host).toBe('www.youtube-nocookie.com')
    expect(frame.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin')
  })

  it('closes with Escape without closing the dialog under it', async () => {
    site({ videos: [] })
    const closed = vi.fn()
    show(<Modal title="Encaissement" onClose={closed} help={<HelpButton id="till.pay" />}><p>pay</p></Modal>)
    expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1)
    await openHelp('till.pay')
    expect(document.querySelectorAll('[role=dialog]')).toHaveLength(2)
    // The panel is the top dialog: the till's keys and the payment's keys wait while it is open.
    const all = document.querySelectorAll('[role=dialog]')
    expect(all[all.length - 1].hasAttribute('data-help-panel')).toBe(true)
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    expect(panel()).toBeNull()
    expect(closed).not.toHaveBeenCalled()
    expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(closed).toHaveBeenCalledTimes(1)
  })

  it('reads right to left in Arabic', async () => {
    site({ videos: [] })
    show(<HelpButton id="till.close" />, { lang: 'ar' })
    expect(document.documentElement.dir).toBe('rtl')
    const button = document.querySelector('[data-help="till.close"]')!
    expect(button.textContent).toBe('مساعدة')
    const p = await openHelp('till.close')
    expect(p.closest('[dir]')?.getAttribute('dir')).toBe('rtl')
    expect(within(p).getByRole('heading', { level: 2 }).textContent).toBe(tr('ar', 'help.till.close.title'))
    expect(p.querySelector('[data-help-steps] li')?.textContent).toContain(tr('ar', 'help.till.close.s1'))
    expect(/[؀-ۿ]/.test(p.textContent ?? '')).toBe(true)
  })
})

describe('the switch on this computer', () => {
  it('hides every help button, at once, and shows them again', () => {
    show(<><HelpButton id="till" /><HelpButton id="stock" /></>)
    expect(document.querySelectorAll('[data-help]')).toHaveLength(2)
    act(() => { savePrefs({ helpVideos: false }) })
    expect(document.querySelectorAll('[data-help]')).toHaveLength(0)
    expect(localStorage.getItem('hri.device.help_videos')).toBe('0')
    cleanup()
    show(<HelpButton id="till" />)
    expect(document.querySelectorAll('[data-help]')).toHaveLength(0)       // still hidden after a restart
    act(() => { savePrefs({ helpVideos: true }) })
    expect(document.querySelectorAll('[data-help]')).toHaveLength(1)
  })
})

describe('the hint at the till', () => {
  const hint = () => document.querySelector('[data-help-hint]')

  it('shows once per computer to a cashier, and goes when dismissed', () => {
    show(<TillHelpHint />)
    expect(hint()?.textContent).toContain(tr('fr', 'help.hint_guide'))
    expect(hint()?.textContent).toContain('Touchez « Aide »')
    fireEvent.click(screen.getByRole('button', { name: tr('fr', 'help.hint_close') }))
    expect(hint()).toBeNull()
    cleanup()
    show(<TillHelpHint />)                                                   // the next till screen, same run
    expect(hint()).toBeNull()
    cleanup()
    forgetHintRun()                                                         // the program started again
    show(<TillHelpHint />)
    expect(hint()).toBeNull()
  })

  it('stays from the closed till to the selling screen, and is gone after a new start even when nobody tapped it', () => {
    show(<TillHelpHint />)                                                  // the closed till
    expect(hint()).not.toBeNull()
    cleanup()
    show(<TillHelpHint />)                                                  // the day opened: the selling screen
    expect(hint()).not.toBeNull()
    cleanup()
    forgetHintRun()                                                         // the program started again
    show(<TillHelpHint />)
    expect(hint()).toBeNull()
  })

  it('goes when a video is opened', async () => {
    site({ videos: [] })
    show(<><TillHelpHint /><HelpButton id="till" /></>)
    expect(hint()).not.toBeNull()
    await openHelp('till')
    expect(hint()).toBeNull()
    cleanup()
    show(<TillHelpHint />)                                                  // not on the next till screen either
    expect(hint()).toBeNull()
  })

  it('is not shown to the owner or the gérant, nor where the buttons are hidden', () => {
    show(<TillHelpHint />, { role: 'owner' })
    expect(hint()).toBeNull()
    cleanup()
    show(<TillHelpHint />, { role: 'gerant' })
    expect(hint()).toBeNull()
    cleanup()
    savePrefs({ helpVideos: false })
    show(<TillHelpHint />)
    expect(hint()).toBeNull()
    expect(localStorage.getItem('hri.help.till_hint')).toBeNull()           // kept for when they come back
  })
})
