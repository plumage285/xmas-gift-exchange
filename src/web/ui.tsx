import type { ReactNode } from 'react'
import type { SubmissionProgress } from '../shared/api.js'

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
 * 「還沒填：小寶、阿德」。全員都好了就回傳 `allDone` 給呼叫端決定要顯示什麼。
 */
export function Pending({
  progress,
  label,
  allDone,
  missingLabel = '還沒填',
}: {
  progress: readonly SubmissionProgress[]
  label: string
  allDone: ReactNode
  missingLabel?: string
}) {
  const missing = progress.filter((p) => !p.done)
  const done = progress.length - missing.length
  return (
    <div className="text-sm">
      <p className="font-medium">
        {label} {done}/{progress.length}
        {missing.length === 0 && ' ✅'}
      </p>
      {missing.length > 0 ? (
        <p className="mt-1 text-muted">{missingLabel}：{missing.map((p) => p.name).join('、')}</p>
      ) : (
        <p className="mt-1">{allDone}</p>
      )}
    </div>
  )
}

export function formatTime(ms: number | null): string {
  if (ms === null) return '—'
  return new Date(ms).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })
}

/** 以 code point 計字數，與伺服器驗證一致（一個 emoji 算一個字） */
export const charCount = (s: string): number => [...s].length
