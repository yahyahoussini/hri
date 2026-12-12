// Files on the shop's computer: saving a backup, reading one back, and the backup folder
// the owner chooses once. Only real browsers have these doors (the folder one only in
// Chrome and Edge); every function here says so plainly instead of failing.
import { BACKUP_EXTENSION } from '../backupFile'

interface Writable { write: (data: string) => Promise<void>; close: () => Promise<void> }
interface FileHandle { createWritable: () => Promise<Writable> }

/** The little of a folder handle (File System Access API) the program uses. A test can stand in for it. */
export interface FolderHandle {
  name: string
  queryPermission?: (o: { mode: 'readwrite' }) => Promise<'granted' | 'prompt' | 'denied'>
  requestPermission?: (o: { mode: 'readwrite' }) => Promise<'granted' | 'prompt' | 'denied'>
  getFileHandle: (name: string, o?: { create?: boolean }) => Promise<FileHandle>
  removeEntry: (name: string) => Promise<void>
  keys: () => AsyncIterable<string>
}

interface Pickers {
  showDirectoryPicker?: (o?: unknown) => Promise<FolderHandle>
  showSaveFilePicker?: (o?: unknown) => Promise<FileHandle>
}
const win = (): Pickers => (typeof window === 'undefined' ? {} : (window as unknown as Pickers))

export const canPickFolder = (): boolean => typeof win().showDirectoryPicker === 'function'

/** Opens the system's folder chooser. null when the person closes it. */
export async function pickFolder(): Promise<FolderHandle | null> {
  try {
    return await win().showDirectoryPicker!({ id: 'hri-backups', mode: 'readwrite' })
  } catch (e: any) {
    if (e?.name === 'AbortError') return null
    throw e
  }
}

/** May the program write in the folder right now? After a restart the browser wants the owner to say yes again. */
export async function folderPermission(folder: FolderHandle, ask = false): Promise<'granted' | 'prompt' | 'denied'> {
  try {
    const now = (await folder.queryPermission?.({ mode: 'readwrite' })) ?? 'granted'
    if (now === 'granted' || !ask) return now
    return (await folder.requestPermission?.({ mode: 'readwrite' })) ?? now
  } catch { return 'denied' }
}

export async function writeToFolder(folder: FolderHandle, name: string, text: string): Promise<void> {
  const file = await folder.getFileHandle(name, { create: true })
  const w = await file.createWritable()
  await w.write(text)
  await w.close()
}

/** Keeps the newest `keep` backup files of the folder (their names carry the date, so sorting by name is sorting by age). */
export async function pruneFolder(folder: FolderHandle, keep: number): Promise<string[]> {
  const names: string[] = []
  for await (const n of folder.keys()) if (n.startsWith('hri-') && n.endsWith(BACKUP_EXTENSION)) names.push(n)
  // hri-<shop>-YYYY-MM-DD-HHMM.hribak: the date is the last 15 characters before the extension.
  const stamp = (n: string) => n.slice(-(BACKUP_EXTENSION.length + 15), -BACKUP_EXTENSION.length)
  names.sort((a, b) => stamp(a).localeCompare(stamp(b)))
  const old = names.slice(0, Math.max(0, names.length - keep))
  for (const n of old) await folder.removeEntry(n)
  return old
}

/** Hands a file to the person: the system's "save as" window where the browser has one, a download otherwise. */
export async function saveFile(name: string, text: string): Promise<'saved' | 'downloaded' | 'cancelled'> {
  const w = win()
  if (typeof w.showSaveFilePicker === 'function') {
    try {
      const handle = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: 'HRI', accept: { 'application/octet-stream': [BACKUP_EXTENSION] } }] })
      const out = await handle.createWritable()
      await out.write(text)
      await out.close()
      return 'saved'
    } catch (e: any) {
      if (e?.name === 'AbortError') return 'cancelled'
      // The window could not be used (an embedded page, a refusal): fall back to a plain download.
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
  return 'downloaded'
}

/** The text of a file the person picked. */
export function readFileText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text()
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsText(file)
  })
}

export async function blobBytes(b: Blob): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof b.arrayBuffer === 'function') return new Uint8Array(await b.arrayBuffer())
  return new Uint8Array(await new Response(b).arrayBuffer())
}
