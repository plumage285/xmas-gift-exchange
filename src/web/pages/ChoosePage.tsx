import { Navigate, useNavigate } from 'react-router'
import { errorMessage, routeForPhase, useBootstrap, useStatus } from '../api.js'
import { useIdentity } from '../identity.js'
import { Art, Card, ErrorText, Loading } from '../ui.js'

/**
 * `/`：選擇「我是誰」（docs/SPEC.md §3、§6）。
 * 不做驗證，選完存 localStorage；已選過就直接依階段導向。
 * 這頁與公布頁是唯二給「邀請卡感」的頁面。
 */
export function ChoosePage() {
  const { personId, setPerson } = useIdentity()
  const bootstrap = useBootstrap()
  const status = useStatus()
  const navigate = useNavigate()

  const phase = status.data?.phase ?? bootstrap.data?.phase
  if (personId !== null && phase) return <Navigate to={routeForPhase(phase)} replace />

  const choose = (id: string) => {
    setPerson(id)
    if (phase) navigate(routeForPhase(phase))
  }

  return (
    <main className="mx-auto max-w-xl px-4 pb-12">
      <div className="py-6 text-center">
        <Art name="hero" className="h-auto w-full" />
        <h1 className="mt-4 text-3xl font-bold">聖誕交換禮物</h1>
        <ol className="mx-auto mt-4 max-w-xs space-y-2 text-left">
          {[
            '用一句話描述你帶的禮物',
            '看看大家的描述，排出你最想要的禮物',
            '禮物揭曉！看你拿到誰的禮物 🎁',
          ].map((step, i) => (
            <li key={i} className="flex items-start gap-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-badge text-sm font-bold text-[#2c5236]">
                {i + 1}
              </span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
      </div>

      <Card className="animate-pop-in">
        <h2 className="text-xl font-bold">你是誰？</h2>
        <p className="mt-1 text-sm text-muted">點自己的名字。之後也能從右上角切換，幫別人填。</p>

        {bootstrap.isPending && <Loading />}
        <ErrorText>{bootstrap.isError && errorMessage(bootstrap.error)}</ErrorText>

        {bootstrap.data && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {bootstrap.data.roster.map((p) => (
              <button
                key={p.personId}
                type="button"
                onClick={() => choose(p.personId)}
                className="btn btn-secondary text-lg"
              >
                {p.name}
              </button>
            ))}
          </div>
        )}
      </Card>

      <div className="mt-8 text-center">
        <Art name="cheers" className="mx-auto h-14" />
      </div>
    </main>
  )
}
