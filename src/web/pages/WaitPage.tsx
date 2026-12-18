import { Link } from 'react-router'
import { useBootstrap, useStatus } from '../api.js'
import { useIdentity } from '../identity.js'
import { PhaseNudge } from '../PhaseNudge.js'
import { Art, Card, Loading, Pending } from '../ui.js'

/**
 * `/wait`：等待中（docs/SPEC.md §6.3）。
 * 每 3 秒輪詢，不用手動重新整理；revealed 時由 PhaseNudge 冒出「結果出爐了」。
 */
export function WaitPage() {
  const status = useStatus()
  const bootstrap = useBootstrap()
  const { personId } = useIdentity()
  const data = status.data
  if (!data) return <Loading />

  const ranking = data.phase === 'ranking'
  const myPrefsDone = data.prefs.find((p) => p.personId === personId)?.done ?? false
  const myName = bootstrap.data?.roster.find((p) => p.personId === personId)?.name ?? ''

  return (
    <div className="space-y-4 pt-2">
      <div className="py-4 text-center">
        <Art name="elf" className="mx-auto h-44" />
        <h1 className="mt-3 text-2xl font-bold">
          {data.phase === 'drawing' ? '抽選中，等管理員公布…' : '等大家排好…'}
        </h1>
      </div>

      <Card className="space-y-4">
        <Pending progress={data.gifts} label="已交禮物描述" missingLabel="還沒交" allDone="" />
        <Pending
          progress={data.prefs}
          label="已交志願序"
          missingLabel="還沒交"
          allDone={ranking ? '大家都排好了，等管理員抽選' : ''}
        />
      </Card>

      {ranking &&
        (myPrefsDone ? (
          <p className="text-center text-sm">
            想改志願序？<Link to="/rank" className="font-bold underline">回去修改</Link>（公布前都能改）
          </p>
        ) : (
          // 代操情境：幫上一個人排完後切到下一個人，這裡要給明顯的入口
          <Link to="/rank" className="btn btn-primary w-full">
            幫{myName}排志願序 →
          </Link>
        ))}

      <PhaseNudge upTo="drawing" />
    </div>
  )
}
