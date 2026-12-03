import { zodResolver } from '@hookform/resolvers/zod'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { Brand } from '@/components/Logo'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/field'
import { useAuth } from '@/hooks/useAuth'
import { errorMessage } from '@/services/http'

const tokenSchema = z.object({ token: z.string().min(8, 'El token tiene al menos 8 caracteres') })
const passSchema = z.object({ email: z.email('Correo no válido'), password: z.string().min(6, 'Mínimo 6 caracteres') })

export function LoginPage() {
  const { loginKind, login } = useAuth()
  const [error, setError] = useState<string | null>(null)
  const isToken = loginKind === 'token'
  const form = useForm<{ token?: string; email?: string; password?: string }>({
    resolver: zodResolver(isToken ? tokenSchema : passSchema) as never,
  })
  const { register, handleSubmit, formState } = form

  return (
    <main className="grid min-h-dvh place-items-center bg-bg p-4">
      <div className="jd-enter w-full max-w-sm rounded-card border border-line bg-surface p-7 shadow-card">
        <div className="text-brand"><Brand /></div>
        <h1 className="mt-6 text-xl font-semibold text-ink">Iniciar sesión</h1>
        <p className="mt-1 text-sm text-ink-2">
          {isToken ? 'Este servidor local exige un token de acceso (definido en LOCAL_API_TOKENS).' : 'Acceso para usuarios autorizados mediante Supabase Auth.'}
        </p>
        <form
          className="mt-5 space-y-4"
          noValidate
          onSubmit={handleSubmit(async (v) => {
            setError(null)
            try {
              await login(v)
            } catch (e) {
              setError(errorMessage(e))
            }
          })}
        >
          {isToken ? (
            <Field label="Token de acceso" htmlFor="token" error={formState.errors.token?.message}>
              <Input id="token" type="password" autoComplete="off" aria-invalid={!!formState.errors.token} {...register('token')} />
            </Field>
          ) : (
            <>
              <Field label="Correo electrónico" htmlFor="email" error={formState.errors.email?.message}>
                <Input id="email" type="email" autoComplete="username" aria-invalid={!!formState.errors.email} {...register('email')} />
              </Field>
              <Field label="Contraseña" htmlFor="password" error={formState.errors.password?.message}>
                <Input id="password" type="password" autoComplete="current-password" aria-invalid={!!formState.errors.password} {...register('password')} />
              </Field>
            </>
          )}
          {error && <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
          <Button type="submit" variant="primary" size="lg" className="w-full" disabled={formState.isSubmitting}>
            {formState.isSubmitting && <Loader2 className="size-4 animate-spin" />}Entrar
          </Button>
        </form>
        <p className="mt-5 text-xs text-ink-2">Los observadores pueden consultar datos, pero no controlar actuadores ni modificar parámetros.</p>
      </div>
    </main>
  )
}
