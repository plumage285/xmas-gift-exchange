import { Navigate, Outlet, Route, Routes } from 'react-router'
import { Header } from './Header.js'
import { useIdentity } from './identity.js'
import { AdminPage } from './pages/AdminPage.js'
import { ChoosePage } from './pages/ChoosePage.js'
import { GiftPage } from './pages/GiftPage.js'
import { RankPage } from './pages/RankPage.js'
import { ResultPage } from './pages/ResultPage.js'
import { WaitPage } from './pages/WaitPage.js'

/** 需要先選身分的頁面：沒選就回 `/` */
function PersonLayout() {
  const { personId } = useIdentity()
  if (personId === null) return <Navigate to="/" replace />
  return (
    <>
      <Header />
      {/* 底部留白給 PhaseNudge 的浮動按鈕 */}
      <main className="mx-auto max-w-xl px-4 pt-2 pb-28">
        <Outlet />
      </main>
    </>
  )
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<ChoosePage />} />
      <Route element={<PersonLayout />}>
        <Route path="/gift" element={<GiftPage />} />
        <Route path="/rank" element={<RankPage />} />
        <Route path="/wait" element={<WaitPage />} />
        <Route path="/result" element={<ResultPage />} />
      </Route>
      <Route path="/admin" element={<AdminPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
