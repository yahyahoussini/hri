// A product's picture on a screen, and the block of the product form that puts one on a product.
// The pictures themselves are kept beside the database (lib/pictures.ts).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Camera, Image as ImageIcon, ImagePlus, Package, Trash2 } from 'lucide-react'
import { useI18n } from '../lib/i18n'
import { pictureTools, usePictureUrl, type Picture } from '../lib/pictures'
import { Button, cx, errorText, useToast } from './kit'

/** The picture of a product, or `empty` when it has none (or while it is being read). */
export function ProductPicture({ id, alt = '', className, empty = null }: { id: string; alt?: string; className?: string; empty?: ReactNode }) {
  const url = usePictureUrl(id)
  if (!url) return <>{empty}</>
  return <img src={url} alt={alt} data-picture={id} loading="lazy" decoding="async" draggable={false} className={className} />
}

/** A small square for lists: the picture, or a quiet box mark for a product without one. */
export function Thumb({ id, className }: { id: string; className?: string }) {
  return (
    <span data-thumb="" className={cx('flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[8px] border border-line bg-white', className)}>
      <ProductPicture id={id} className="h-full w-full object-contain" empty={<Package className="h-4 w-4 text-line" aria-hidden />} />
    </span>
  )
}

/** A screen that is touched rather than clicked: there the device's own camera app takes the photo. */
function touchScreen(): boolean {
  try { return typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(pointer: coarse)').matches } catch { return false }
}

/**
 * The picture block of the product form: what the product shows now, and three plain actions:
 * take a photo, choose an image, remove. An image can also be dropped on the block or pasted.
 * On a computer "take a photo" opens its camera right here, framed as a square; on a phone or a
 * tablet it opens the device's camera. Where no camera opens, the person is told to choose an image.
 */
export function PictureField({ url, onPicked, onRemove }: { url: string | null; onPicked: (picture: Picture) => void; onRemove: () => void }) {
  const { t, tt } = useI18n()
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const shotRef = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const [cam, setCam] = useState<'off' | 'starting' | 'live'>('off')
  const [busy, setBusy] = useState(false)
  const picked = useRef(onPicked)
  picked.current = onPicked

  const stop = () => {
    stream.current?.getTracks().forEach((x) => x.stop())
    stream.current = null
    setCam('off')
  }
  // The camera never stays on behind a closed form.
  useEffect(() => () => { stream.current?.getTracks().forEach((x) => x.stop()); stream.current = null }, [])
  useEffect(() => {
    const v = videoRef.current
    if (cam !== 'live' || !v || !stream.current) return
    v.srcObject = stream.current
    void v.play().catch(() => { /* the picture still shows once the person touches the page */ })
  }, [cam])

  const take = async (file: Blob | null | undefined, square = false) => {
    if (!file) return
    setBusy(true)
    try { picked.current(await pictureTools.prepare(file, { square })) }
    catch (e) { toast(errorText(e, t, tt), 'bad') }
    finally { setBusy(false) }
  }
  const takeRef = useRef(take)
  takeRef.current = take

  // An image copied elsewhere (a supplier's site, a message) can be pasted while the form is open.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'))
      if (!f) return
      e.preventDefault()
      void takeRef.current(f)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  const openCamera = async () => {
    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
    if (touchScreen() || typeof media?.getUserMedia !== 'function') { shotRef.current?.click(); return }
    setCam('starting')
    try {
      stream.current = await media.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      setCam('live')
    } catch {
      stream.current = null
      setCam('off')
      toast(t('pic.no_camera'), 'bad')
    }
  }

  const shoot = async () => {
    const v = videoRef.current
    if (!v || !v.videoWidth) return
    const c = document.createElement('canvas')
    c.width = v.videoWidth; c.height = v.videoHeight
    c.getContext('2d')?.drawImage(v, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/jpeg', 0.92))
    stop()
    await take(blob, true)
  }

  const fromInput = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; void take(f) }

  return (
    <div data-testid="picture-field" className="rounded-btn border border-line p-3"
      onDragOver={(e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault() }}
      onDrop={(e) => { const f = e.dataTransfer?.files?.[0]; if (f) { e.preventDefault(); void take(f) } }}>
      <div className="flex items-start gap-3">
        <div className={cx('flex shrink-0 items-center justify-center overflow-hidden rounded-[12px] border border-line bg-white', cam === 'live' ? 'h-40 w-40' : 'h-24 w-24')}>
          {cam === 'live'
            ? <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
            : url ? <img src={url} alt="" data-testid="picture-preview" className="h-full w-full object-contain" />
              : <ImageIcon className="h-7 w-7 text-line" aria-hidden />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-bold text-ink">{t('pic.title')}</div>
          <p className="mt-0.5 text-[12.5px] text-body">{t(cam === 'live' ? 'pic.frame_hint' : 'pic.hint')}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {cam === 'live' ? (
              <>
                <Button type="button" size="sm" icon={<Camera className="h-4 w-4" />} onClick={shoot}>{t('pic.shoot')}</Button>
                <Button type="button" variant="ghost" size="sm" onClick={stop}>{t('common.cancel')}</Button>
              </>
            ) : (
              <>
                <Button type="button" variant="soft" size="sm" icon={<Camera className="h-4 w-4" />} busy={busy || cam === 'starting'} onClick={openCamera}>{t('pic.take')}</Button>
                <Button type="button" variant="ghost" size="sm" icon={<ImagePlus className="h-4 w-4" />} disabled={busy} onClick={() => fileRef.current?.click()}>{t('pic.choose')}</Button>
                {url && <Button type="button" variant="ghost" size="sm" icon={<Trash2 className="h-4 w-4" />} disabled={busy} onClick={onRemove}>{t('pic.remove')}</Button>}
              </>
            )}
          </div>
        </div>
      </div>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" tabIndex={-1} aria-label={t('pic.choose')} data-testid="picture-file" onChange={fromInput} />
      <input ref={shotRef} type="file" accept="image/*" capture="environment" className="hidden" tabIndex={-1} aria-label={t('pic.take')} data-testid="picture-shot" onChange={fromInput} />
    </div>
  )
}
