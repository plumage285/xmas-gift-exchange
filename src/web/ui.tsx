import type { ReactNode } from 'react'
import { KIND_LABEL, KINDS, type Kind, type SubmissionProgress } from '../shared/api.js'

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`card p-5 ${className}`}>{children}</section>
}

/**
 * 插圖（§6.0）。去背圖放在 public/art/（已裁掉透明邊框、縮到約 2 倍顯示尺寸）。
 * `src` 為 null 時退回 emoji 佔位（目前全部都有素材了）。
 *
 * 呼叫端的 className 同時給圖片與 emoji 用：圖片吃高度（h-*），emoji 吃字級（text-*）。
 */
const ART = {
  hero: { emoji: '⛄🍬🎅🧝🦌🎄', label: '雪人、糖果杖、聖誕老人、精靈、馴鹿、聖誕樹', src: '/art/hero.webp' },
  present: { emoji: '🎁', label: '紅禮物盒角色', src: '/art/present.png' },
  elf: { emoji: '🧝', label: '倒立精靈', src: '/art/elf.png' },
  ornament: { emoji: '🎈', label: '奔跑的條紋吊飾', src: '/art/ornament.png' },
  mistletoe: { emoji: '🌿', label: '槲寄生', src: '/art/mistletoe.png' },
  cheers: { emoji: '🥂', label: '碰杯', src: '/art/cheers.png' },
} satisfies Record<string, { emoji: string; label: string; src: string | null }>

export type ArtName = keyof typeof ART

export function Art({ name, className = '' }: { name: ArtName; className?: string }) {
  const art = ART[name]
  if (art.src !== null) {
    return (
      <img
        src={art.src}
        alt=""
        aria-hidden
        draggable={false}
        className={`inline-block w-auto object-contain select-none ${className}`}
      />
    )
  }
  return (
    <span
      aria-hidden
      title={art.label}
      className={`inline-flex select-none items-center justify-center ${className}`}
    >
      {art.emoji}
    </span>
  )
}

/** 分隔線：中央放槲寄生，不用純線（§6.0） */
export function Divider() {
  return (
    <div className="my-4 flex items-center gap-3" role="separator">
      <span className="h-0.5 flex-1 rounded bg-ink/30" />
      <Art name="mistletoe" className="h-7" />
      <span className="h-0.5 flex-1 rounded bg-ink/30" />
    </div>
  )
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (children === null || children === undefined || children === '') return null
  return (
    <p role="alert" className="mt-2 font-medium text-accent">
      {children}
    </p>
  )
}

export function Loading({ label = '載入中…' }: { label?: string }) {
  return <p className="py-8 text-center text-muted">{label}</p>
}

/**
 * 兩種禮物的進度（docs/SPEC.md §6.1）。名單切成互不重疊的三組：
 * 「都還沒填」「正常版還沒填」「跳蚤版還沒填」—— 同一個人只會出現在一組，
 * 幫忙的人一眼就知道每個人還缺哪一份。
 *
 * `kinds` 只放目前還能交的種類；只剩一種時就只列那一種。
 */
export function KindPending({
  progress,
  kinds,
  label,
  verb,
  allDone,
}: {
  progress: readonly SubmissionProgress[]
  kinds: readonly Kind[]
  /** 例：「已交禮物描述」 */
  label: string
  /** 例：「填」→「都還沒填」「正常版還沒填」 */
  verb: string
  allDone: ReactNode
}) {
  if (kinds.length === 0) return null
  // 不參加某一種的人，那一種不算分母也不算缺（§1.4）
  const counts = kinds.map((k) => {
    const joined = progress.filter((p) => p[k].participating)
    const prefix = kinds.length > 1 ? `${KIND_LABEL[k]} ` : ''
    return `${prefix}${joined.filter((p) => p[k].done).length}/${joined.length}`
  })
  const missingOf = (p: SubmissionProgress) =>
    kinds.filter((k) => p[k].participating && !p[k].done)

  const groups: Array<{ title: string; names: string[] }> = []
  if (kinds.length > 1) {
    groups.push({
      title: `都還沒${verb}`,
      names: progress.filter((p) => missingOf(p).length === kinds.length).map((p) => p.name),
    })
  }
  for (const k of kinds) {
    groups.push({
      title: `${KIND_LABEL[k]}還沒${verb}`,
      names: progress
        .filter((p) => {
          const m = missingOf(p)
          return m.length === 1 && m[0] === k
        })
        .map((p) => p.name),
    })
  }
  const anyMissing = groups.some((g) => g.names.length > 0)

  return (
    <div className="text-sm">
      <p className="font-medium">
        {label}：{counts.join('・')}
        {!anyMissing && ' ✅'}
      </p>
      {anyMissing ? (
        <ul className="mt-1 space-y-0.5">
          {groups
            .filter((g) => g.names.length > 0)
            .map((g) => (
              <li key={g.title}>
                <span className="font-medium">{g.title}：</span>
                <span className="text-muted">{g.names.join('、')}</span>
              </li>
            ))}
        </ul>
      ) : (
        <p className="mt-1">{allDone}</p>
      )}
    </div>
  )
}

/**
 * 正常版／跳蚤版切換（分頁樣式的兩顆按鈕）。切換只換畫面，各分頁的輸入由呼叫端保存。
 * `badges` 用來標示「已送出 ✓」「有未送出的修改 •」之類的狀態。
 */
export function KindTabs({
  value,
  onChange,
  badges = {},
  disabled = {},
}: {
  value: Kind
  onChange: (kind: Kind) => void
  badges?: Partial<Record<Kind, ReactNode>>
  disabled?: Partial<Record<Kind, boolean>>
}) {
  return (
    <div role="tablist" className="grid grid-cols-2 gap-2 rounded-full border-2 border-ink bg-card p-1">
      {KINDS.map((k) => {
        const active = k === value
        return (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={disabled[k] === true}
            onClick={() => onChange(k)}
            className={`flex min-h-11 items-center justify-center gap-1 rounded-full px-3 font-bold transition-colors disabled:opacity-40 ${
              active ? 'bg-accent text-on-accent' : 'text-ink'
            }`}
          >
            {KIND_LABEL[k]}
            {badges[k] !== undefined && <span className="text-sm font-normal">{badges[k]}</span>}
          </button>
        )
      })}
    </div>
  )
}

export function formatTime(ms: number | null): string {
  if (ms === null) return '—'
  return new Date(ms).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })
}

/** 以 code point 計字數，與伺服器驗證一致（一個 emoji 算一個字） */
export const charCount = (s: string): number => [...s].length
