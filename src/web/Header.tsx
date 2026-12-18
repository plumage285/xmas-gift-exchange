import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import type { StatusResponse, SubmissionProgress } from '../shared/api.js'
import { routeForPhase, useBootstrap, useStatus } from './api.js'
import { useIdentity } from './identity.js'

/** 身分選單要標示的是「目前階段該交的東西」交了沒 */
function progressFor(status: StatusResponse | undefined): SubmissionProgress[] | null {
  if (!status) return null
  if (status.phase === 'collecting') return status.gifts
  if (status.phase === 'ranking') return status.prefs
  return null
}

/**
 * 常駐 header：`你是 阿德 ▾`（docs/SPEC.md §3）。
 *
 * 切換身分是常態功能不是例外 —— 長輩的手機常由別人代為操作。
 * 選單列出全員、勾出目前身分、標示已填／未填，並提供「切回自己」。
 */
export function Header() {
  const { personId, homePersonId, setPerson } = useIdentity()
  const bootstrap = useBootstrap()
  const status = useStatus()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const roster = bootstrap.data?.roster ?? []
  const nameOf = (id: string | null) => roster.find((p) => p.personId === id)?.name ?? '…'
  const progress = progressFor(status.data)
  const doneOf = new Map(progress?.map((p) => [p.personId, p.done]))

  // 切換身分 = 要開始幫這個人操作，所以直接帶到目前階段的頁面。
  // 否則在 /wait 幫第一個人排完後切到第二個人，會卡在等待頁找不到排序入口。
  // 這是使用者主動的動作，不違反「階段切換不自動換頁」（那條是怕輸入被丟掉）。
  const choose = (id: string) => {
    setPerson(id)
    setOpen(false)
    const phase = status.data?.phase
    if (phase) navigate(routeForPhase(phase))
  }

  return (
    <header className="sticky top-0 z-20 bg-bg/95 backdrop-blur">
      <div className="mx-auto flex max-w-xl items-center justify-between px-4 py-2">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="font-display text-lg font-bold"
          aria-label="回首頁"
        >
          🎄 交換禮物
        </button>

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            className="btn btn-secondary px-4 text-base"
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            你是 {nameOf(personId)} <span aria-hidden>▾</span>
          </button>

          {open && (
            <div
              role="menu"
              className="card animate-pop-in absolute right-0 mt-2 max-h-[70vh] w-64 overflow-y-auto p-2"
            >
              {homePersonId !== null && homePersonId !== personId && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => choose(homePersonId)}
                  className="mb-1 flex min-h-12 w-full items-center rounded-xl bg-badge/30 px-3 text-left font-bold"
                >
                  ↩ 切回自己（{nameOf(homePersonId)}）
                </button>
              )}
              <p className="px-3 py-1 text-xs text-muted">
                幫別人填？選他的名字{progress ? '（✓ = 已交）' : ''}
              </p>
              {roster.map((p) => {
                const current = p.personId === personId
                const done = doneOf.get(p.personId)
                return (
                  <button
                    key={p.personId}
                    type="button"
                    role="menuitemradio"
                    aria-checked={current}
                    onClick={() => choose(p.personId)}
                    className={`flex min-h-12 w-full items-center justify-between rounded-xl px-3 text-left ${
                      current ? 'bg-ink/10 font-bold' : ''
                    }`}
                  >
                    <span>
                      {current ? '● ' : ''}
                      {p.name}
                      {p.personId === homePersonId && <span className="text-muted">（我）</span>}
                    </span>
                    {done !== undefined && (
                      <span className={`text-sm ${done ? '' : 'text-muted'}`}>
                        {done ? '✓ 已交' : '未交'}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
