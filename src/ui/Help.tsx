// The help on the screens: a small button in each screen's header and in the important dialogs, and the
// panel it opens. Where the seller put a video for that screen the button says "▶ Vidéo" and the panel shows
// it, in Darija when there is one (then the person's language, then French), with the few steps of the
// screen written out under it. Where there is no video the button says "Aide" and the panel is the steps
// alone: no promise of a video that is not there.
// The owner hides the buttons on a computer in Réglages › Appareils (device preference helpVideos).
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, CircleHelp, ExternalLink, Play, PlayCircle, X } from 'lucide-react'
import { useDevicePrefs } from '../lib/devices/prefs'
import { helpKeys, type HelpId } from '../lib/help/topics'
import { clock, helpOpened, hintSeen, hintShowing, markHintSeen, onHelpOpened, setHintShowing, useManifest, videosFor, youtubeEmbed, youtubeWatch, type Video, type VideoLang } from '../lib/help/videos'
import { useI18n } from '../lib/i18n'
import { useRuntime } from '../lib/local/runtime'
import { useSession } from '../lib/session'
import { Note, Spinner, cx } from './kit'

/** Whether a screen has a video at all (false while the list of videos is being read, and without internet). */
const useHasVideo = (id: HelpId) => { const m = useManifest(); const { lang } = useI18n(); return !!m && videosFor(m, id, lang).length > 0 }

/** The help button of a screen or a dialog: "▶ Vidéo", or "Aide" where there are only the written steps. Nothing at all when the buttons are switched off on this computer. */
export function HelpButton({ id, className }: { id: HelpId; className?: string }) {
  const { t } = useI18n()
  const [prefs] = useDevicePrefs()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const hasVideo = useHasVideo(id)
  if (!prefs.helpVideos) return null
  const label = t('help.open', { title: t(helpKeys(id).title) })
  return (
    <>
      <button ref={button} type="button" data-help={id} aria-label={label} title={label}
        onClick={() => { helpOpened(); setOpen(true) }}
        className={cx('no-print inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-brand-lav bg-brand-tint px-3 py-1.5 text-[13px] font-bold leading-none text-brand transition hover:bg-brand-lav/60', className)}>
        {hasVideo ? <PlayCircle className="h-4 w-4" aria-hidden /> : <CircleHelp className="h-4 w-4" aria-hidden />}{t(hasVideo ? 'help.video' : 'help.guide')}
      </button>
      {open && <HelpPanel id={id} onClose={() => { setOpen(false); button.current?.focus() }} />}
    </>
  )
}

/** The panel: the video when there is one, its title and length, and the steps of the screen. */
export function HelpPanel({ id, onClose }: { id: HelpId; onClose: () => void }) {
  const { t, lang, dir } = useI18n()
  const rt = useRuntime()
  const manifest = useManifest()
  const [chosen, setChosen] = useState<VideoLang | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const keys = helpKeys(id)
  const list = manifest ? videosFor(manifest, id, lang) : []
  const video = list.find((v) => v.lang === chosen) ?? list[0] ?? null

  // Escape closes this panel only, not the dialog under it (the payment, the closing of the day).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  useEffect(() => { closeRef.current?.focus() }, [])

  const title = video?.title ?? t(keys.title)
  return createPortal(
    <div className="no-print fixed inset-0 z-50 flex items-end justify-center bg-ink/55 sm:items-center sm:p-4" dir={dir}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal aria-labelledby={`help-title-${id}`} data-help-panel={id}
        className="flex max-h-[94vh] w-full flex-col overflow-hidden rounded-t-[18px] bg-white shadow-pop sm:max-w-2xl sm:rounded-card">
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-brand">{video ? <PlayCircle className="h-5 w-5" /> : <BookOpen className="h-5 w-5" />}</span>
          <div className="min-w-0 flex-1">
            <h2 id={`help-title-${id}`} className="text-[19px] font-extrabold leading-tight tracking-tight text-ink">{title}</h2>
            {video && (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-body">
                <span data-video-lang={video.lang} className="rounded-full bg-brand-tint px-2.5 py-0.5 font-bold text-brand">{t(`help.lang.${video.lang}`)}</span>
                {video.seconds && <span className="num" dir="ltr">{t('help.length', { time: clock(video.seconds) })}</span>}
              </div>
            )}
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label={t('help.close')} title={t('help.close')}
            className="rounded-btn p-2 text-body hover:bg-panel"><X className="h-6 w-6" /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {!manifest ? <Spinner label={t('help.loading')} /> : video ? (
            <>
              <Player key={`${video.id}|${video.lang}`} video={video} embed={manifest.youtubeEmbed} online={rt.online} />
              {list.length > 1 && (
                <div className="flex flex-wrap items-center gap-2 text-[13px] font-bold text-body">
                  <span>{t('help.also_in')}</span>
                  {list.filter((v) => v !== video).map((v) => (
                    <button key={v.lang} type="button" onClick={() => setChosen(v.lang)}
                      className="rounded-full border border-line px-3 py-1 text-ink hover:border-brand hover:text-brand">{t(`help.lang.${v.lang}`)}</button>
                  ))}
                </div>
              )}
            </>
          ) : null}
          <div>
            <h3 className="mb-2 text-[12px] font-extrabold uppercase tracking-wider text-mute">{t('help.steps')}</h3>
            <ol className="space-y-2" data-help-steps="">
              {keys.steps.map((k, i) => (
                <li key={k} className="flex items-start gap-3">
                  <span className="num flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand text-[14px] font-extrabold text-white">{i + 1}</span>
                  <span className="pt-0.5 text-[15px] leading-snug text-ink">{t(k)}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
        <div className="flex justify-end border-t border-line bg-panel/50 px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-btn bg-brand px-6 py-3 text-[15px] font-bold text-white hover:bg-brand-dark">{t('help.close')}</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** The video itself: a file played here, or a YouTube video opened in a new page (or played here when allowed). */
function Player({ video, embed, online }: { video: Video; embed: boolean; online: boolean }) {
  const { t } = useI18n()
  const [started, setStarted] = useState(false)
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLVideoElement>(null)
  const big = (
    <span className="flex h-20 w-20 items-center justify-center rounded-full bg-white text-brand shadow-pop">
      <Play className="ms-1 h-10 w-10 fill-current" aria-hidden />
    </span>
  )
  if (video.kind === 'youtube') {
    if (embed && started) {
      return (
        <div className="aspect-video w-full overflow-hidden rounded-card bg-ink">
          <iframe src={youtubeEmbed(video.youtube)} title={t('help.play')} className="h-full w-full" allowFullScreen
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerPolicy="strict-origin-when-cross-origin" />
        </div>
      )
    }
    return (
      <div className="space-y-2">
        {embed ? (
          <button type="button" onClick={() => setStarted(true)} aria-label={t('help.play')}
            className="flex aspect-video w-full items-center justify-center rounded-card bg-brand">{big}</button>
        ) : (
          <a href={youtubeWatch(video.youtube)} target="_blank" rel="noopener noreferrer" data-help-link=""
            className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-card bg-brand text-white">
            {big}
            <span className="inline-flex items-center gap-1.5 text-[16px] font-extrabold">{t('help.youtube')}<ExternalLink className="h-4 w-4" aria-hidden /></span>
            <span className="text-[13px] text-white/80">{t('help.youtube_sub')}</span>
          </a>
        )}
        {!online && <Note tone="warn">{t('help.offline')}</Note>}
      </div>
    )
  }
  if (failed) return <Note tone="warn">{t('help.failed')}</Note>
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-card bg-ink">
      {/* preload="none": nothing is downloaded before the person taps play (a till may be on a phone's data). */}
      <video ref={ref} className="h-full w-full" preload="none" playsInline controls={started} lang={video.lang === 'darija' ? 'ar-MA' : video.lang}
        onPlay={() => setStarted(true)} onError={() => setFailed(true)}>
        <source src={video.src} type={video.type} onError={() => setFailed(true)} />
      </video>
      {!started && (
        <button type="button" aria-label={t('help.play')} className="absolute inset-0 flex items-center justify-center bg-brand/90"
          onClick={() => { setStarted(true); void ref.current?.play()?.catch(() => { /* the controls are there to try again */ }) }}>
          {big}
        </button>
      )}
    </div>
  )
}

/**
 * The first time a cashier opens the till on this computer: one small line pointing at the help button.
 * Shown once per computer: it stays while the program runs (closed till, then selling) until it is
 * dismissed or a video is opened, and does not come back after the program is started again.
 */
export function TillHelpHint() {
  const { t } = useI18n()
  const s = useSession()
  const [prefs] = useDevicePrefs()
  const hasVideo = useHasVideo('till')
  const [show, setShow] = useState(() => prefs.helpVideos && s.m.role === 'caissier' && (hintShowing() || !hintSeen()))
  useEffect(() => { if (show) { markHintSeen(); setHintShowing(true) } }, [show])
  useEffect(() => onHelpOpened(() => setShow(false)), [])
  if (!show || !prefs.helpVideos) return null
  return (
    <div data-help-hint="" role="status" className="no-print mb-3 flex items-center gap-3 rounded-btn border border-brand-lav bg-brand-tint px-3 py-2 text-[14px] font-bold text-brand">
      {hasVideo ? <PlayCircle className="h-5 w-5 shrink-0" aria-hidden /> : <CircleHelp className="h-5 w-5 shrink-0" aria-hidden />}
      <span className="min-w-0 flex-1">{t(hasVideo ? 'help.hint' : 'help.hint_guide')}</span>
      <button type="button" onClick={() => { setHintShowing(false); setShow(false) }} className="shrink-0 rounded-btn px-2.5 py-1 text-[13px] hover:bg-brand-lav/60">{t('help.hint_close')}</button>
    </div>
  )
}
