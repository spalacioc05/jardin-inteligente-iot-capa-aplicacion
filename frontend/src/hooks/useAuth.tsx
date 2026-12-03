import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Principal, Role } from '@/types/api'
import { service } from '@/services'

type Phase = 'loading' | 'login' | 'ready' | 'error'
interface Ctx {
  phase: Phase
  principal: Principal | null
  loginKind: 'none' | 'token' | 'password'
  error: unknown
  login: (c: { token?: string; email?: string; password?: string }) => Promise<void>
  logout: () => Promise<void>
  retry: () => void
  /** El observador sólo consulta; operador/administrador controlan y configuran. */
  canControl: boolean
  isAdmin: boolean
  role: Role | null
}

const AuthCtx = createContext<Ctx | null>(null)
export const useAuth = () => {
  const c = useContext(AuthCtx)
  if (!c) throw new Error('useAuth fuera de AuthProvider')
  return c
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const [phase, setPhase] = useState<Phase>('loading')
  const [principal, setPrincipal] = useState<Principal | null>(null)
  const [loginKind, setLoginKind] = useState<Ctx['loginKind']>('none')
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    setPhase('loading')
    service.auth.init().then(
      (r) => {
        if (!alive) return
        setPrincipal(r.principal)
        setLoginKind(r.loginKind)
        setPhase(r.requiresLogin ? 'login' : 'ready')
      },
      (e) => {
        if (!alive) return
        setError(e)
        setPhase('error')
      },
    )
    return () => { alive = false }
  }, [attempt])

  const login = useCallback<Ctx['login']>(async (c) => {
    const p = await service.auth.login(c)
    setPrincipal(p)
    setPhase('ready')
  }, [])
  const logout = useCallback(async () => {
    await service.auth.logout()
    qc.clear()
    setPrincipal(null)
    setPhase('login')
  }, [qc])

  const value = useMemo<Ctx>(
    () => ({
      phase, principal, loginKind, error, login, logout, retry: () => setAttempt((a) => a + 1),
      canControl: principal?.role === 'admin' || principal?.role === 'operator',
      isAdmin: principal?.role === 'admin',
      role: principal?.role ?? null,
    }),
    [phase, principal, loginKind, error, login, logout],
  )
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}
