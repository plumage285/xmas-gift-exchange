import { useNavigate } from 'react-router'
import { kindLabels, kindsIn, PAGE_ORDER, routeFor, useStatus, type PageRoute } from './api.js'

/**
 * 階段切換一律「冒出按鈕」，不自動換頁（docs/SPEC.md §6）——
 * 有人可能正在重寫描述，自動跳轉會把輸入丟掉。
 *
 * 兩種禮物各有階段，由 routeFor() 算出「現在該在哪一頁」；比目前這頁還後面才冒出按鈕。
 */
export function PhaseNudge({ page }: { page: PageRoute }) {
  const status = useStatus()
  const navigate = useNavigate()
  const phases = status.data?.phases
  if (!phases) return null

  const target = routeFor(phases)
  if (PAGE_ORDER.indexOf(target) <= PAGE_ORDER.indexOf(page)) return null

  const message: Record<PageRoute, string> = {
    '/gift': '回到填禮物描述 →',
    '/rank': '可以開始挑禮物了 →',
    '/wait': '正在抽選，去等結果 →',
    '/result': `🎁 ${kindLabels(kindsIn(phases, 'revealed'))}結果出爐了，點開看看 →`,
  }

  return (
    <div className="animate-pop-in fixed inset-x-0 bottom-0 z-30 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <button
        type="button"
        onClick={() => navigate(target)}
        className="btn btn-primary mx-auto flex w-full max-w-xl text-lg"
      >
        {message[target]}
      </button>
    </div>
  )
}
