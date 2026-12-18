import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import type { PublicResult } from '../../shared/api.js'
import { errorMessage, useBootstrap, useResult, useStatus } from '../api.js'
import { useIdentity } from '../identity.js'
import { Art, Card, Divider, ErrorText, Loading } from '../ui.js'
import { Verify } from '../Verify.js'

type Assignment = PublicResult['assignment'][number]
type ChainNode = PublicResult['cycles'][number][number]

/**
 * `/result`：公布頁（docs/SPEC.md §7）。
 * ① 我的卡片（翻牌）② 傳遞鏈 ③ 查詢對照表 ④ 彩蛋（統計、搶禮物故事、驗算）
 *
 * **不顯示任何機率** —— 現場沒人想聽解釋，徒增困惑。
 */
export function ResultPage() {
  const status = useStatus()
  const revealed = status.data?.phase === 'revealed'
  const result = useResult(revealed)

  if (!status.data) return <Loading />
  if (!revealed) {
    return (
      <Card className="mt-4 text-center">
        <Art name="present" className="mx-auto h-24" />
        <p className="mt-2">還沒公布，再等一下下…</p>
      </Card>
    )
  }
  if (result.isPending) return <Loading label="拆禮物中…" />
  if (result.isError) return <ErrorText>{errorMessage(result.error)}</ErrorText>

  return <ResultView result={result.data} />
}

function ResultView({ result }: { result: PublicResult }) {
  const { personId } = useIdentity()
  const bootstrap = useBootstrap()
  const roster = bootstrap.data?.roster ?? []
  // 「換個人查看」只換這張卡在看誰，不改本機身分
  const [viewing, setViewing] = useState(personId)

  const mine = result.assignment.find((a) => a.receiverId === viewing)

  return (
    <div className="space-y-6 pt-2">
      <div className="text-center">
        <Art name="hero" className="h-auto w-full" />
        <h1 className="mt-2 text-3xl font-bold">結果出爐 🎉</h1>
      </div>

      {mine && (
        <MyCard
          key={mine.receiverId}
          entry={mine}
          isMe={mine.receiverId === personId}
          rankDepth={result.rankDepth}
        />
      )}

      <div className="text-center">
        <label className="inline-flex items-center gap-2">
          <span className="font-medium">換個人查看</span>
          <select
            className="field w-auto pr-8"
            value={viewing ?? ''}
            onChange={(e) => setViewing(e.target.value)}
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
      <Lookup assignment={result.assignment} />

      <Divider />
      <Extras result={result} />

      <div className="pt-4 text-center">
        <Art name="cheers" className="mx-auto h-16" />
        <p className="mt-1 font-display">聖誕快樂！</p>
      </div>
    </div>
  )
}

// ---------- ① 我的卡片 ----------

function MyCard({
  entry,
  isMe,
  rankDepth,
}: {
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
          aria-label={`${who}要拿的禮物，點擊翻開`}
          tabIndex={flipped ? -1 : 0}
        >
          <Art name="present" className="h-36" />
          <span className="font-display text-xl">{who}要拿的禮物是…</span>
          <span className="btn btn-primary pointer-events-none">點擊翻開</span>
        </button>

        <div
          className="flip-face flip-front card flex min-h-64 flex-col items-center justify-center gap-3 p-6 text-center"
          aria-hidden={!flipped}
        >
          <p className="text-sm text-muted">{who}要拿的禮物是</p>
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
 * cycle[i] 帶的禮物給了 cycle[i+1]；最後一節用「回到 X」收尾，不畫回捲線。
 */
function Chains({ cycles }: { cycles: PublicResult['cycles'] }) {
  return (
    <section>
      <h2 className="text-xl font-bold">傳遞鏈</h2>
      <p className="mt-1 text-sm text-muted">A → B 表示 A 帶的禮物給 B。點名字看他帶了什麼。</p>
      <div className="mt-3 space-y-4">
        {cycles.map((cycle, k) => (
          <Card key={k}>
            <h3 className="font-bold">
              第 {k + 1} 圈（{cycle.length} 人）
            </h3>
            {cycle.length === 2 ? <Swap pair={cycle} /> : <Chain cycle={cycle} />}
          </Card>
        ))}
      </div>
    </section>
  )
}

function NodeChip({ node }: { node: ChainNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="min-h-12 rounded-full border-2 border-ink bg-card px-5 font-bold"
      >
        {node.name}
      </button>
      {open && (
        <p className="animate-pop-in mt-1 max-w-64 text-center text-sm text-muted">
          帶了「{node.giftDescr}」
        </p>
      )}
    </div>
  )
}

function Chain({ cycle }: { cycle: ChainNode[] }) {
  const first = cycle[0]
  return (
    <div className="mt-3 flex flex-col items-center">
      {cycle.map((node, i) => (
        <div key={node.personId} className="flex flex-col items-center">
          <NodeChip node={node} />
          {i < cycle.length - 1 && (
            <div className="flex flex-col items-center py-1 text-sm text-muted" aria-label="給">
              <span>│ 給</span>
              <span>▼</span>
            </div>
          )}
        </div>
      ))}
      {first && <p className="mt-2 text-sm text-muted">╰──→ 回到 {first.name}</p>}
    </div>
  )
}

/** 長度 2 的環標示為「互換」 */
function Swap({ pair }: { pair: ChainNode[] }) {
  const [a, b] = pair
  if (!a || !b) return null
  return (
    <div className="mt-3 flex items-start justify-center gap-3">
      <NodeChip node={a} />
      <span className="pt-3 text-xl" aria-label="互換">
        ⇄
      </span>
      <NodeChip node={b} />
      <span className="mt-3 rounded-full bg-badge/40 px-2 text-sm">互換</span>
    </div>
  )
}

// ---------- ③ 查詢對照表 ----------

/** 按名字排序的完整列表，沒帶手機的人也能在這裡被查到（§7）。不做搜尋框，直接瀏覽 */
function Lookup({ assignment }: { assignment: Assignment[] }) {
  const rows = [...assignment].sort((a, b) => a.giver.localeCompare(b.giver, 'zh-Hant-TW'))
  return (
    <section>
      <h2 className="text-xl font-bold">查詢對照表</h2>
      <Card className="mt-3">
        <ul className="divide-y divide-ink/15">
          {rows.map((r) => (
            <li key={r.receiverId} className="py-2">
              <p className="text-lg">
                <span className="font-bold">{r.giver}</span>
                <span className="mx-2 text-muted">─給→</span>
                <span className="font-bold">{r.receiver}</span>
              </p>
              <p className="text-sm text-muted">「{r.giftDescr}」</p>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  )
}

// ---------- ④ 彩蛋 ----------

function Extras({ result }: { result: PublicResult }) {
  const { rankHistogram, contested } = result
  const ranks = Object.keys(rankHistogram)
    .filter((k) => k !== 'unranked' && (rankHistogram[k] ?? 0) > 0)
    .sort((a, b) => Number(a) - Number(b))
  const unranked = rankHistogram['unranked'] ?? 0

  return (
    <section className="space-y-4">
      <h2 className="text-xl font-bold">彩蛋</h2>

      <Card>
        <h3 className="font-bold">滿意度統計</h3>
        <p className="mt-1">
          {[...ranks.map((r) => `第${r}志願 ${rankHistogram[r]} 人`), `沒排到 ${unranked} 人`].join(
            '／',
          )}
        </p>
        <p className="mt-1 text-xs text-muted">「沒排到」包含沒填志願序、交給系統分配的人。</p>
      </Card>

      {contested.length > 0 && (
        <Card>
          <h3 className="font-bold">搶禮物故事</h3>
          <ul className="mt-2 space-y-2">
            {contested.map((c) => {
              const names = c.contenders.map((p) => p.name)
              const won = c.contenders.some((p) => p.personId === c.winner.personId)
              return (
                <li key={c.giftId}>
                  {names.join('、')} 都把「{c.giftDescr}」排第一，
                  {won ? (
                    <>
                      最後由 <b>{c.winner.name}</b> 拿到
                      {names.length === 2 &&
                        `，${names.find((n) => n !== c.winner.name)} 讓了一步`}
                    </>
                  ) : (
                    <>
                      結果被 <b>{c.winner.name}</b> 拿走了 😆
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        </Card>
      )}

      <Verify result={result} />
    </section>
  )
}
