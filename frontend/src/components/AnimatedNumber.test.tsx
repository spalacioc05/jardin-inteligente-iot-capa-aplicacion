import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AnimatedNumber } from './AnimatedNumber'

describe('AnimatedNumber', () => {
  it('muestra el valor exacto al montar y, con movimiento reducido, salta al nuevo valor real', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    const { rerender, container } = render(<AnimatedNumber value={10} digits={1} />)
    expect(container).toHaveTextContent('10,0')
    rerender(<AnimatedNumber value={42.5} digits={1} />)
    expect(container).toHaveTextContent('42,5')
    expect(container.querySelector('[data-value="42.5"]')).not.toBeNull()
    vi.unstubAllGlobals()
    void screen
  })
})
