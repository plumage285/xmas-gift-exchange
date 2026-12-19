import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { DESCR_MAX, KIND_LABEL, KINDS, type Kind } from '../../shared/api.js'
import { errorMessage, kindLabels, kindsIn, postJson, useStatus } from '../api.js'
import { lastGiftKey, readLocal, useIdentity, useLocal, writeLocal } from '../identity.js'
import { PhaseNudge } from '../PhaseNudge.js'
import { Art, Card, charCount, Divider, ErrorText, KindPending, KindTabs } from '../ui.js'

/** `/gift`：填兩種禮物的描述（docs/SPEC.md §6.1） */
export function GiftPage() {
  const { personId } = useIdentity()
  if (personId === null) return null
  // 以 personId 當 key：切換身分時整個表單重建，不會把上一個人的輸入帶過去
  return <GiftForm key={personId} personId={personId} />
}

type Drafts = Record<Kind, string>

function GiftForm({ personId }: { personId: string }) {
  const status = useStatus()
  const queryClient = useQueryClient()
  const lastNormal = useLocal(lastGiftKey(personId, 'normal'))
  const lastFlea = useLocal(lastGiftKey(personId, 'flea'))
  const last: Record<Kind, string | null> = { normal: lastNormal, flea: lastFlea }

  const [picked, setPicked] = useState<Kind>('normal')
  // 兩個分頁的輸入都留在這裡，切來切去不會不見；預填上次送出的內容方便修改
  const [drafts, setDrafts] = useState<Drafts>(() => ({
    normal: readLocal(lastGiftKey(personId, 'normal')) ?? '',
    flea: readLocal(lastGiftKey(personId, 'flea')) ?? '',
  }))
  const [justSent, setJustSent] = useState<Kind[]>([])

  const phases = status.data?.phases
  const me = status.data?.gifts.find((p) => p.personId === personId)
  /** 管理員可設定某人不參加某一種（§1.4）；那一種的分頁不能點，也不會送出 */
  const joins = (k: Kind) => me?.[k].participating ?? true
  const joined = KINDS.filter(joins)
  const tab = joins(picked) ? picked : (joined[0] ?? picked)
  const open = (k: Kind) => joins(k) && (phases === undefined || phases[k] === 'collecting')

  const trimmed = (k: Kind) => drafts[k].trim()
  const tooLong = (k: Kind) => charCount(trimmed(k)) > DESCR_MAX
  /**
   * 只送「有填、而且跟上次送出的不一樣」的那幾種。
   * 只填一種代表只想更新那一種，另一種不送，伺服器上的舊描述就不會被覆蓋。
   */
  const toSend = KINDS.filter((k) => open(k) && trimmed(k) !== '' && trimmed(k) !== last[k])
  const invalid = KINDS.filter((k) => open(k) && tooLong(k))

  const submit = useMutation({
    mutationFn: (descrs: Partial<Drafts>) => postJson('/api/gift', { personId, descrs }),
    onSuccess: (_data, descrs) => {
      // 伺服器不回傳自己的描述（匿名性），只能存在本機
      const sent = KINDS.filter((k) => descrs[k] !== undefined)
      for (const k of sent) writeLocal(lastGiftKey(personId, k), descrs[k] as string)
      setJustSent(sent)
      void queryClient.invalidateQueries({ queryKey: ['status'] })
    },
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (toSend.length === 0 || invalid.length > 0) return
    submit.mutate(Object.fromEntries(toSend.map((k) => [k, trimmed(k)])))
  }

  const edit = (value: string) => {
    setDrafts((d) => ({ ...d, [tab]: value }))
    setJustSent([])
  }

  /** 分頁上的小標記：超過字數 ⚠️、有未送出的修改 •、已送出 ✓ */
  const badges: Partial<Record<Kind, string>> = {}
  for (const k of KINDS) {
    if (!joins(k)) badges[k] = '不參加'
    else if (tooLong(k)) badges[k] = '⚠️'
    else if (toSend.includes(k)) badges[k] = '•'
    else if (last[k] !== null) badges[k] = '✓'
  }

  const length = charCount(trimmed(tab))
  const collecting = phases ? kindsIn(phases, 'collecting') : [...KINDS]

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 pt-2">
        <h1 className="text-2xl font-bold">寫禮物描述</h1>
        <Art name="present" className="h-12" />
      </div>

      <Card>
        <form onSubmit={onSubmit}>
          <KindTabs
            value={tab}
            onChange={setPicked}
            badges={badges}
            disabled={{ normal: !joins('normal'), flea: !joins('flea') }}
          />

          <label htmlFor="descr" className="mt-4 block font-medium">
            你帶的{KIND_LABEL[tab]}禮物是…
          </label>
          <input
            id="descr"
            className="field mt-2"
            value={drafts[tab]}
            onChange={(e) => edit(e.target.value)}
            placeholder={tab === 'normal' ? '例：喜歡喝咖啡的人會用到' : '例：看了會笑出來的東西'}
            enterKeyHint="send"
            autoComplete="off"
            disabled={!open(tab)}
          />
          <div className="mt-1 flex justify-between gap-2 text-sm">
            <span className="text-muted">讓別人判斷想不想要，但不要直接寫出是什麼禮物 🤫</span>
            <span className={`shrink-0 ${tooLong(tab) ? 'font-bold text-accent' : 'text-muted'}`}>
              {length}/{DESCR_MAX}
            </span>
          </div>

          <button
            type="submit"
            className="btn btn-primary mt-4 w-full"
            disabled={toSend.length === 0 || invalid.length > 0 || submit.isPending}
          >
            {submit.isPending
              ? '送出中…'
              : toSend.length === 0
                ? '送出'
                : `送出${kindLabels(toSend)}`}
          </button>
          {joined.length > 1 && (
            <p className="mt-2 text-center text-xs text-muted">
              兩種可以分開寫、分開送；只改一種的話，另一種會保留上次送出的內容。
            </p>
          )}
          {justSent.length > 0 && !submit.isPending && (
            <p className="mt-2 text-center font-medium">✅ 收到{kindLabels(justSent)}了！</p>
          )}
          <ErrorText>
            {invalid.length > 0 && `${kindLabels(invalid)}超過 ${DESCR_MAX} 個字了`}
          </ErrorText>
          <ErrorText>{submit.isError && errorMessage(submit.error)}</ErrorText>
          {!open(tab) && (
            <ErrorText>
              {joins(tab)
                ? `${KIND_LABEL[tab]}描述已經截止，不能再修改了`
                : '這個身分沒有參加禮物交換'}
            </ErrorText>
          )}
        </form>

        <Divider />

        <div className="text-sm">
          <p className="font-medium">我上次提交的內容</p>
          <dl className="mt-1 space-y-1">
            {joined.map((k) => (
              <div key={k} className="rounded-xl bg-ink/5 px-3 py-2">
                <dt className="text-xs text-muted">{KIND_LABEL[k]}</dt>
                <dd className="break-words">
                  {last[k] ?? <span className="text-muted">（這支手機上還沒有紀錄）</span>}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-1 text-xs text-muted">
            只存在這支手機上，伺服器不會回傳你的描述。清除瀏覽器資料或換手機後消失是正常的 ——
            要改直接重新送出就會覆蓋。
          </p>
        </div>
      </Card>

      {status.data && (
        <Card>
          <KindPending
            progress={status.data.gifts}
            kinds={collecting}
            label="已交禮物描述"
            verb="填"
            allDone="大家都填完了，等管理員開放排序（現在還可以改描述）"
          />
        </Card>
      )}

      <PhaseNudge page="/gift" />
    </div>
  )
}
