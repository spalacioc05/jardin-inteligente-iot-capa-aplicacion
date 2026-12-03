import { describe, expect, it, vi } from 'vitest'
import { fetchPaged } from './rangeFetch'

const make = (total: number) => vi.fn(async (page: number, size: number) => ({
  total, items: Array.from({ length: Math.max(0, Math.min(size, total - (page - 1) * size)) }, (_, i) => (page - 1) * size + i),
}))

describe('fetchPaged', () => {
  it('trae todas las páginas cuando caben en el tope', async () => {
    const f = make(2500)
    const r = await fetchPaged(f, 1000, 20_000)
    expect(r.items).toHaveLength(2500)
    expect(r.truncated).toBe(false)
    expect(f).toHaveBeenCalledTimes(3)
    expect(new Set(r.items).size).toBe(2500)
  })
  it('respeta el tope de filas, lo declara y no pide páginas de más', async () => {
    const f = make(50_000)
    const r = await fetchPaged(f, 1000, 3500)
    expect(r.items).toHaveLength(3500)
    expect(r.total).toBe(50_000)
    expect(r.truncated).toBe(true)
    expect(f).toHaveBeenCalledTimes(4)
  })
  it('un rango vacío hace una sola consulta', async () => {
    const f = make(0)
    expect(await fetchPaged(f, 1000, 100)).toEqual({ items: [], total: 0, truncated: false })
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('se cancela con la señal', async () => {
    const ac = new AbortController()
    ac.abort()
    await expect(fetchPaged(make(5000), 1000, 5000, ac.signal)).rejects.toThrow(/cancelada/)
  })
})
