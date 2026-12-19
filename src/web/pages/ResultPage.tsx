import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { KIND_LABEL, KINDS, type Kind, type PublicResult } from '../../shared/api.js'
import { errorMessage, kindsIn, useBootstrap, useResult, useStatus } from '../api.js'
import { useIdentity } from '../identity.js'
import { PhaseNudge } from '../PhaseNudge.js'
import { Art, Card, Divider, ErrorText, KindTabs, Loading } from '../ui.js'

type Assignment = PublicResult['assignment'][number]
type ChainNode = PublicResult['cycles'][number][number]

/**
 * `/result`：公布頁（docs/SPEC.md §7）。兩種禮物分開公布，用分頁切換；
 * 還沒公布的那一種顯示等待中。每種各有：
 * ① 我的卡片（翻牌）② 傳遞鏈（含禮物描述）③ 全部志願序（標出各自拿到哪一個）
 *
 * **不顯示任何機率** —— 現場沒人想聽解釋，徒增困惑。
 */
export function ResultPage() {
  const status = useStatus()
  const { personId } = useIdentity()
  const [picked, setPicked] = useState<Kind | null>(null)
  // 「換個人查看」只換卡片在看誰，不改本機身分；兩個分頁共用
  const [viewing, setViewing] = useState(personId)

  const phases = status.data?.phases
  if (!phases) return <Loading />

  const revealed = kindsIn(phases, 'revealed')
  // 沒手動選過分頁時，預設看第一個已公布的
  const tab = picked ?? revealed[0] ?? 'normal'

  const badges: Partial<Record<Kind, string>> = {}
  for (const k of KINDS) if (phases[k] !== 'revealed') badges[k] = '未公布'

  return (
    <div className="space-y-6 pt-2">
      <div className="text-center">
        <Art name="hero" className="h-auto w-full" />
        <h1 className="mt-2 text-3xl font-bold">
          {revealed.length > 0 ? '結果出爐 🎉' : '還沒公布'}
        </h1>
      </div>

      <KindTabs value={tab} onChange={setPicked} badges={badges} />

      {phases[tab] === 'revealed' ? (
        <KindResult key={tab} kind={tab} viewing={viewing} onView={setViewing} />
      ) : (
        <Card className="text-center">
          <Art name="present" className="mx-auto h-24" />
          <p className="mt-2 font-medium">{KIND_LABEL[tab]}還沒公布，再等一下下…</p>
          {phases[tab] === 'ranking' &&
            status.data?.prefs.find((p) => p.personId === personId)?.[tab].participating && (
            <Link to="/rank" className="mt-2 inline-block font-bold underline">
              {KIND_LABEL[tab]}還在排志願序，去排 →
            </Link>
          )}
        </Card>
      )}

      <div className="pt-4 text-center">
        <Art name="cheers" className="mx-auto h-16" />
        <p className="mt-1 font-display">聖誕快樂！</p>
      </div>

      <PhaseNudge page="/result" />
    </div>
  )
}

function KindResult({
  kind,
  viewing,
  onView,
}: {
  kind: Kind
  viewing: string | null
  onView: (personId: string) => void
}) {
  const result = useResult(kind, true)
  if (result.isPending) return <Loading label="拆禮物中…" />
  if (result.isError) return <ErrorText>{errorMessage(result.error)}</ErrorText>
  return <ResultView result={result.data} viewing={viewing} onView={onView} />
}

function ResultView({
  result,
  viewing,
  onView,
}: {
  result: PublicResult
  viewing: string | null
  onView: (personId: string) => void
}) {
  const { personId } = useIdentity()
  const bootstrap = useBootstrap()
  const roster = bootstrap.data?.roster ?? []

  const mine = result.assignment.find((a) => a.receiverId === viewing)

  return (
    <div className="space-y-6">
      {mine && (
        <MyCard
          key={`${result.kind}:${mine.receiverId}`}
          kind={result.kind}
          entry={mine}
          isMe={mine.receiverId === personId}
          rankDepth={result.rankDepth}
        />
      )}
      {!mine && viewing !== null && (
        <Card className="text-center">
          <p className="font-medium">
            {viewing === personId ? '你' : roster.find((p) => p.personId === viewing)?.name}
            沒有參加{KIND_LABEL[result.kind]}的交換
          </p>
        </Card>
      )}

      <div className="text-center">
        <label className="inline-flex items-center gap-2">
          <span className="font-medium">換個人查看</span>
          <select
            className="field w-auto pr-8"
            value={viewing ?? ''}
            onChange={(e) => onView(e.target.value)}
          >
            {roster.map((p) => (
              <option key={p.personId} value={p.personId}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <Divider />
      <Chains cycles={result.cycles} />

      <Divider />
      <AllRankings result={result} />
    </div>
  )
}

// ---------- ① 我的卡片 ----------

function MyCard({
  kind,
  entry,
  isMe,
  rankDepth,
}: {
  kind: Kind
  entry: Assignment
  isMe: boolean
  rankDepth: number
}) {
  const [flipped, setFlipped] = useState(false)
  const who = isMe ? '你' : entry.receiver

  return (
    <div className="flip">
      <div className={`flip-inner flip-stack ${flipped ? 'is-flipped' : ''}`}>
        <button
          type="button"
          className="flip-face flip-back card flex min-h-64 flex-col items-center justify-center gap-3 p-6"
          onClick={() => setFlipped(true)}
          aria-label={`${who}要拿的${KIND_LABEL[kind]}禮物，點擊翻開`}
          tabIndex={flipped ? -1 : 0}
        >
          <Art name="present" className="h-36" />
          <span className="font-display text-xl">
            {who}要拿的{KIND_LABEL[kind]}禮物是…
          </span>
          <span className="btn btn-primary pointer-events-none">點擊翻開</span>
        </button>

        <div
          className="flip-face flip-front card flex min-h-64 flex-col items-center justify-center gap-3 p-6 text-center"
          aria-hidden={!flipped}
        >
          <p className="text-sm text-muted">
            {who}要拿的{KIND_LABEL[kind]}禮物是
          </p>
          <p className="font-display text-2xl leading-snug break-words">🎁「{entry.giftDescr}」</p>
          <p className="text-lg">
            來自 → <span className="font-bold">{entry.giver}</span>
          </p>
          {/* 拿到的不在自己排的順位內（含完全沒填）整句不顯示（§7） */}
          {entry.rank <= rankDepth && (
            <p className="rounded-full bg-badge/40 px-4 py-1 font-medium">
              恭喜{who}拿到第 {entry.rank} 順位想要的禮物 🎯
            </p>
          )}
        </div>
      </div>
      {flipped && <Confetti />}
    </div>
  )
}

const CONFETTI_COLORS = ['#B83A2C', '#2C5236', '#E09A2B', '#FFF9E9', '#1E2240']

/** 簡單的 DOM 彩帶，跑完 4 秒自己消失。prefers-reduced-motion 時 CSS 會直接隱藏 */
function Confetti() {
  const [alive, setAlive] = useState(true)
  useEffect(() => {
    const t = setTimeout(() => setAlive(false), 4000)
    return () => clearTimeout(t)
  }, [])

  const pieces = useMemo(
    () =>
      Array.from({ length: 48 }, (_, i) => ({
        left: Math.random() * 100,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        drift: `${(Math.random() - 0.5) * 30}vw`,
        spin: `${(Math.random() - 0.5) * 1080}deg`,
        dur: `${2 + Math.random() * 1.5}s`,
        delay: `${Math.random() * 0.4}s`,
      })),
    [],
  )

  if (!alive) return null
  return (
    <div aria-hidden>
      {pieces.map((p, i) => (
        <span
          key={i}
          className="confetti"
          style={
            {
              left: `${p.left}vw`,
              background: p.color,
              '--drift': p.drift,
              '--spin': p.spin,
              '--dur': p.dur,
              '--delay': p.delay,
            } as CSSProperties
          }
        />
      ))}
    </div>
  )
}

// ---------- ② 傳遞鏈 ----------

/**
 * 垂直鏈，不畫環狀圖 —— 390px 寬的直向螢幕上環狀 SVG 只會擠成一團。
 * cycle[i] 帶的禮物給了 cycle[i+1]；每一步直接寫出是哪份禮物，
 * 最後一步照樣畫回第一個人，整圈讀起來是同一種句型。
 */
function Chains({ cycles }: { cycles: PublicResult['cycles'] }) {
  return (
    <section>
      <h2 className="text-xl font-bold">傳遞鏈</h2>
      <div className="mt-3 space-y-4">
        {cycles.map((cycle, k) => (
          <Card key={k}>
            <h3 className="font-bold">
              第 {k + 1} 圈（{cycle.length} 人{cycle.length === 2 ? '・互換' : ''}）
            </h3>
            <Chain cycle={cycle} />
          </Card>
        ))}
      </div>
    </section>
  )
}

function NameChip({ name }: { name: string }) {
  return (
    <span className="inline-flex min-h-12 items-center rounded-full border-2 border-ink bg-card px-5 font-bold">
      {name}
    </span>
  )
}

function Chain({ cycle }: { cycle: ChainNode[] }) {
  const first = cycle[0]
  if (!first) return null
  return (
    <div className="mt-3 flex flex-col items-center">
      {cycle.map((node) => (
        <div key={node.personId} className="flex flex-col items-center">
          <NameChip name={node.name} />
          <div className="flex flex-col items-center px-2 py-1 text-center text-sm">
            <span className="text-muted">│</span>
            <span className="max-w-72 break-words">
              <span className="text-muted">給</span> 🎁「{node.giftDescr}」
            </span>
            <span className="text-muted">│</span>
            <span className="text-muted">▼</span>
          </div>
        </div>
      ))}
      <NameChip name={first.name} />
    </div>
  )
}

// ---------- ③ 全部志願序 ----------

/**
 * 每個人排了什麼，並在他實際拿到的那一項打勾。
 * 拿到的不在志願序裡（含留空、沒交）就不會有勾。
 */
function AllRankings({ result }: { result: PublicResult }) {
  const { rankings } = result.verification
  const descrOf = new Map(result.assignment.map((a) => [a.giftId, a.giftDescr]))

  return (
    <section>
      <h2 className="text-xl font-bold">全部志願序</h2>
      <p className="mt-1 text-sm text-muted">✓ 是最後拿到的那一份</p>
      <Card className="mt-3">
        <ul className="divide-y divide-ink/15">
          {result.assignment.map((a) => {
            const ranking = rankings[a.receiverId]
            return (
              <li key={a.receiverId} className="py-3">
                <p className="font-bold">{a.receiver}</p>
                {ranking === undefined ? (
                  <p className="text-sm text-muted">沒交志願序</p>
                ) : ranking.length === 0 ? (
                  <p className="text-sm text-muted">留空，交給系統</p>
                ) : (
                  <ol className="mt-1 space-y-0.5 text-sm">
                    {ranking.map((giftId, i) => {
                      const got = giftId === a.giftId
                      return (
                        <li key={giftId} className={`flex gap-2 ${got ? 'font-bold' : ''}`}>
                          <span className="w-5 shrink-0 text-right">{i + 1}.</span>
                          <span className="min-w-0 flex-1 break-words">
                            {descrOf.get(giftId) ?? giftId}
                          </span>
                          <span className="w-5 shrink-0" aria-label={got ? '拿到這份' : undefined}>
                            {got ? '✓' : ''}
                          </span>
                        </li>
                      )
                    })}
                  </ol>
                )}
              </li>
            )
          })}
        </ul>
      </Card>
    </section>
  )
}
