/** Detección de WebGL para decidir si se carga la escena 3D o se usa el gemelo SVG como alternativa. */

export function detectWebGL(doc?: Pick<Document, 'createElement'>): boolean {
  // jsdom (pruebas unitarias) no implementa WebGL: se evita el ruido de «not implemented» de su canvas
  if (!doc && typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return false
  try {
    doc ??= document
    const canvas = doc.createElement('canvas') as HTMLCanvasElement
    if (typeof canvas.getContext !== 'function') return false
    const ctx = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
    if (!ctx) return false
    // libera el contexto de prueba para no gastar uno de los (pocos) contextos del navegador
    ;(ctx as WebGLRenderingContext).getExtension?.('WEBGL_lose_context')?.loseContext()
    return true
  } catch {
    return false
  }
}
