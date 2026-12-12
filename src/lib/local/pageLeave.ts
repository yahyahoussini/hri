// The page going away: hidden behind another window, the screen locked, the tab closed. Whoever keeps
// something in memory asks to be told, and saves it then. Outside a browser nothing is listened to.
export function onPageLeaving(save: () => void): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return () => { /* no page to leave */ }
  const onHide = () => { if (document.visibilityState === 'hidden') save() }
  document.addEventListener('visibilitychange', onHide)
  window.addEventListener('pagehide', save)
  window.addEventListener('beforeunload', save)
  return () => {
    document.removeEventListener('visibilitychange', onHide)
    window.removeEventListener('pagehide', save)
    window.removeEventListener('beforeunload', save)
  }
}
