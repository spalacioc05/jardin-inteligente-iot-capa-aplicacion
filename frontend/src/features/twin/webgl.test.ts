import { describe, expect, it, vi } from 'vitest'
import { detectWebGL } from './webgl'

const docWith = (getContext: (kind: string) => unknown) => ({ createElement: () => ({ getContext }) }) as unknown as Document

describe('detección de WebGL', () => {
  it('jsdom no tiene WebGL', () => expect(detectWebGL()).toBe(false))

  it('acepta webgl2 y libera el contexto de prueba', () => {
    const lose = vi.fn()
    const ctx = { getExtension: () => ({ loseContext: lose }) }
    expect(detectWebGL(docWith((k) => (k === 'webgl2' ? ctx : null)))).toBe(true)
    expect(lose).toHaveBeenCalled()
  })

  it('cae a webgl 1 si no hay webgl2', () => {
    expect(detectWebGL(docWith((k) => (k === 'webgl' ? {} : null)))).toBe(true)
  })

  it('sin ningún contexto, o si el navegador lanza, devuelve false', () => {
    expect(detectWebGL(docWith(() => null))).toBe(false)
    expect(detectWebGL(docWith(() => { throw new Error('bloqueado') }))).toBe(false)
    expect(detectWebGL({ createElement: () => ({}) } as unknown as Document)).toBe(false)
  })
})
