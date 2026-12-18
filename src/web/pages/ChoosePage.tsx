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
        <p className="mt-2 text-muted">寫一句禮物描述 → 挑想要的 → 交給程式公平分配</p>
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
