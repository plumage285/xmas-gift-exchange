import { useNavigate } from 'react-router'
import type { Phase } from '../shared/api.js'
import { phaseIndex, routeForPhase, useStatus } from './api.js'

const MESSAGE: Record<Phase, string> = {
  collecting: '回到填禮物描述 →',
  ranking: '可以開始挑禮物了 →',
  drawing: '正在抽選，去等結果 →',
  revealed: '🎁 結果出爐了，點開看看 →',
}

/**
 * 階段切換一律「冒出按鈕」，不自動換頁（docs/SPEC.md §6）——
 * 有人可能正在重寫描述，自動跳轉會把輸入丟掉。
 *
 * `upTo` 是這一頁還適用的最後一個階段；輪詢到的階段超過它才冒出按鈕。
 */
export function PhaseNudge({ upTo }: { upTo: Phase }) {
  const status = useStatus()
  const navigate = useNavigate()
  const phase = status.data?.phase
  if (!phase || phaseIndex(phase) <= phaseIndex(upTo)) return null

  return (
    <div className="animate-pop-in fixed inset-x-0 bottom-0 z-30 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <button
        type="button"
        onClick={() => navigate(routeForPhase(phase))}
        className="btn btn-primary mx-auto flex w-full max-w-xl text-lg"
      >
        {MESSAGE[phase]}
      </button>
    </div>
  )
}
