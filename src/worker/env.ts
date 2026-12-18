export type Env = {
  DB: D1Database
  /** 管理端點密碼。只存在 Worker secret 與管理員手機，絕不進版控（docs/SPEC.md §3） */
  ADMIN_SECRET: string
}

export type AppEnv = { Bindings: Env }

/** 回應錯誤用。狀態碼限定成字面量聯集，避免依賴 Hono 的內部型別路徑 */
export class ApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 500,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}
