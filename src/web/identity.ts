import { useCallback, useSyncExternalStore } from 'react'

/**
 * 本機身分與快取（docs/SPEC.md §3）。
 *
 * 一支手機常會代操多人（幫長輩填），所以**所有快取都依 personId 分開存**，
 * 否則幫阿公填完切回自己，就會看到阿公的內容。
 *
 * | key                   | 內容                         |
 * |-----------------------|------------------------------|
 * | personId              | 目前身分                     |
 * | homePersonId          | 本機第一次選的身分（切回自己）|
 * | lastGift:<personId>   | 該身分上次提交的描述         |
 * | rankDraft:<personId>  | 該身分尚未送出的志願序草稿   |
 */

const KEY_PERSON = 'personId'
const KEY_HOME = 'homePersonId'
export const lastGiftKey = (personId: string): string => `lastGift:${personId}`
export const rankDraftKey = (personId: string): string => `rankDraft:${personId}`

/** 同分頁內的變更通知；跨分頁靠瀏覽器原生的 storage 事件 */
const LOCAL_EVENT = 'xmas-local-storage'

/** 無痕模式或儲存空間滿時 localStorage 可能丟例外，一律吞掉 —— 快取不是必要資料 */
export function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // 寫不進去就算了：最壞情況只是「我上次提交的內容」或草稿不見
  }
  window.dispatchEvent(new Event(LOCAL_EVENT))
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('storage', onChange)
  window.addEventListener(LOCAL_EVENT, onChange)
  return () => {
    window.removeEventListener('storage', onChange)
    window.removeEventListener(LOCAL_EVENT, onChange)
  }
}

/** 訂閱某個 localStorage key，其他元件寫入時會跟著更新 */
export function useLocal(key: string | null): string | null {
  return useSyncExternalStore(subscribe, () => (key === null ? null : readLocal(key)))
}

export type Identity = {
  personId: string | null
  homePersonId: string | null
  /** 切換身分。第一次選的身分會記成 home，之後「切回自己」用 */
  setPerson: (personId: string) => void
  /** 忘記本機身分（回到選擇頁） */
  clear: () => void
}

export function useIdentity(): Identity {
  const personId = useLocal(KEY_PERSON)
  const homePersonId = useLocal(KEY_HOME)

  const setPerson = useCallback((id: string) => {
    if (readLocal(KEY_HOME) === null) writeLocal(KEY_HOME, id)
    writeLocal(KEY_PERSON, id)
  }, [])

  const clear = useCallback(() => {
    writeLocal(KEY_PERSON, null)
    writeLocal(KEY_HOME, null)
  }, [])

  return { personId, homePersonId, setPerson, clear }
}
