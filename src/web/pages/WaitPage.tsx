import { Link } from 'react-router'
import { KIND_LABEL, KINDS } from '../../shared/api.js'
import { kindLabels, kindsIn, useBootstrap, useStatus } from '../api.js'
import { useIdentity } from '../identity.js'
import { PhaseNudge } from '../PhaseNudge.js'
import { Art, Card, KindPending, Loading } from '../ui.js'

const PHASE_TEXT = {
  collecting: '填描述中',
  ranking: '排志願序中',
  drawing: '已抽選，等公布',
  revealed: '已公布',
} as const

/**
 * `/wait`：等待中（docs/SPEC.md §6.3）。
 * 每 3 秒輪詢，不用手動重新整理；有結果公布時由 PhaseNudge 冒出「結果出爐了」。
 */
export function WaitPage() {
  const status = useStatus()
  const bootstrap = useBootstrap()
  const { personId } = useIdentity()
  const data = status.data
  if (!data) return <Loading />

  const ranking = kindsIn(data.phases, 'ranking')
  const collecting = kindsIn(data.phases, 'collecting')
  const mine = data.prefs.find((p) => p.personId === personId)
  // 沒參加的那一種不用排（§1.4）
  const myRanking = ranking.filter((k) => mine?.[k].participating ?? true)
  const myMissing = myRanking.filter((k) => !(mine?.[k].done ?? false))
  const myName = bootstrap.data?.roster.find((p) => p.personId === personId)?.name ?? ''

  return (
    <div className="space-y-4 pt-2">
      <div className="py-4 text-center">
        <Art name="elf" className="mx-auto h-44" />
        <h1 className="mt-3 text-2xl font-bold">
          {collecting.length > 0
            ? '還在填禮物描述…'
            : ranking.length > 0
              ? '等大家排好…'
              : '抽選中，等管理員公布…'}
        </h1>
        <p className="mt-1 text-sm text-muted">
          {KINDS.map((k) => `${KIND_LABEL[k]}：${PHASE_TEXT[data.phases[k]]}`).join('／')}
        </p>
      </div>

      <Card className="space-y-4">
        <KindPending
          progress={data.gifts}
          kinds={KINDS}
          label="已交禮物描述"
          verb="交"
          allDone=""
        />
        <KindPending
          progress={data.prefs}
          kinds={ranking}
          label="已交志願序"
          verb="交"
          allDone="大家都排好了，等管理員抽選"
        />
      </Card>

      {myRanking.length > 0 &&
        (myMissing.length === 0 ? (
          <p className="text-center text-sm">
            想改志願序？<Link to="/rank" className="font-bold underline">回去修改</Link>（抽選前都能改）
          </p>
        ) : (
          // 代操情境：幫上一個人排完後切到下一個人，這裡要給明顯的入口
          <Link to="/rank" className="btn btn-primary w-full">
            幫{myName}排{kindLabels(myMissing)}志願序 →
          </Link>
        ))}

      <PhaseNudge page="/wait" />
    </div>
  )
}
