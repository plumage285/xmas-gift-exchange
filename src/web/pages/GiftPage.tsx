import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { DESCR_MAX } from '../../shared/api.js'
import { errorMessage, postJson, useStatus } from '../api.js'
import { lastGiftKey, useIdentity, useLocal, writeLocal } from '../identity.js'
import { PhaseNudge } from '../PhaseNudge.js'
import { Art, Card, charCount, Divider, ErrorText, Pending } from '../ui.js'

/** `/gift`：填禮物描述（docs/SPEC.md §6.1） */
export function GiftPage() {
  const { personId } = useIdentity()
  if (personId === null) return null
  // 以 personId 當 key：切換身分時整個表單重建，不會把上一個人的輸入帶過去
  return <GiftForm key={personId} personId={personId} />
}

function GiftForm({ personId }: { personId: string }) {
  const status = useStatus()
  const queryClient = useQueryClient()
  const lastGift = useLocal(lastGiftKey(personId))
  const [descr, setDescr] = useState(lastGift ?? '')
  const [saved, setSaved] = useState(false)

  const trimmed = descr.trim()
  const length = charCount(trimmed)
  const tooLong = length > DESCR_MAX
  const unchanged = trimmed === lastGift

  const submit = useMutation({
    mutationFn: (text: string) => postJson('/api/gift', { personId, descr: text }),
    onSuccess: (_data, text) => {
      // 伺服器不回傳自己的描述（匿名性），只能存在本機
      writeLocal(lastGiftKey(personId), text)
      setSaved(true)
      void queryClient.invalidateQueries({ queryKey: ['status'] })
    },
  })

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (length === 0 || tooLong) return
    submit.mutate(trimmed)
  }

  const phase = status.data?.phase
  const closed = phase !== undefined && phase !== 'collecting'

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 pt-2">
        <h1 className="text-2xl font-bold">寫一句禮物描述</h1>
        <Art name="present" className="h-12" />
      </div>

      <Card>
        <form onSubmit={onSubmit}>
          <label htmlFor="descr" className="font-medium">
            你帶的禮物是…
          </label>
          <input
            id="descr"
            className="field mt-2"
            value={descr}
            onChange={(e) => {
              setDescr(e.target.value)
              setSaved(false)
            }}
            placeholder="例：喜歡喝咖啡的人會用到"
            enterKeyHint="send"
            autoComplete="off"
            disabled={closed}
          />
          <div className="mt-1 flex justify-between text-sm">
            <span className="text-muted">讓別人判斷想不想要，但不要直接寫出是什麼禮物 🤫</span>
            <span className={tooLong ? 'font-bold text-accent' : 'text-muted'}>
              {length}/{DESCR_MAX}
            </span>
          </div>

          <button
            type="submit"
            className="btn btn-primary mt-4 w-full"
            disabled={closed || length === 0 || tooLong || submit.isPending || (unchanged && saved)}
          >
            {submit.isPending ? '送出中…' : lastGift === null ? '送出' : '更新描述'}
          </button>
          {saved && !submit.isPending && <p className="mt-2 text-center font-medium">✅ 收到了！</p>}
          <ErrorText>{submit.isError && errorMessage(submit.error)}</ErrorText>
          {closed && <ErrorText>描述已經截止，不能再修改了</ErrorText>}
        </form>

        <Divider />

        <div className="text-sm">
          <p className="font-medium">我上次提交的內容</p>
          <p className="mt-1 break-words rounded-xl bg-ink/5 px-3 py-2">
            {lastGift ?? <span className="text-muted">（這支手機上還沒有紀錄）</span>}
          </p>
          <p className="mt-1 text-xs text-muted">
            只存在這支手機上，伺服器不會回傳你的描述。清除瀏覽器資料或換手機後消失是正常的 ——
            要改直接重新送出就會覆蓋。
          </p>
        </div>
      </Card>

      {status.data && (
        <Card>
          <Pending
            progress={status.data.gifts}
            label="已交禮物描述"
            allDone={
              phase === 'collecting'
                ? '大家都填完了，等管理員開放排序（現在還可以改描述）'
                : '大家都填完了'
            }
          />
        </Card>
      )}

      <PhaseNudge upTo="collecting" />
    </div>
  )
}
