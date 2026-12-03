/** Entorno de iluminación PROCEDURAL (sin HDRI, sin CDN, sin archivos): una caja de luz con paneles emisivos
 *  convertida a mapa de entorno con PMREM. Da reflejos y relleno suaves a los materiales PBR. */
import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import { BackSide, Color, Mesh, MeshBasicMaterial, PMREMGenerator, PlaneGeometry, Scene, SphereGeometry } from 'three'

export function ProceduralEnvironment({ dark }: { dark: boolean }) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    const env = new Scene()
    const dome = new Mesh(new SphereGeometry(30, 24, 16), new MeshBasicMaterial({ color: new Color(dark ? '#1b2530' : '#b9c4cf'), side: BackSide }))
    env.add(dome)
    const panel = (w: number, h: number, pos: [number, number, number], k: number, tint = '#ffffff') => {
      const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: new Color(tint).multiplyScalar(k), side: 2 }))
      m.position.set(...pos); m.lookAt(0, 0, 0); env.add(m)
    }
    const k = dark ? 0.55 : 1
    panel(22, 10, [0, 20, 6], 7 * k)            // luz de techo
    panel(10, 14, [-18, 8, 10], 4 * k, '#fff4e6') // relleno cálido lateral
    panel(10, 14, [18, 6, -8], 3.2 * k, '#e6f1ff') // contraluz frío
    panel(18, 5, [0, 4, 22], 2.4 * k)           // suave frontal
    const pmrem = new PMREMGenerator(gl)
    const rt = pmrem.fromScene(env, 0.02)
    const prev = scene.environment
    scene.environment = rt.texture
    scene.environmentIntensity = dark ? 0.5 : 0.62
    invalidate()
    return () => {
      scene.environment = prev
      rt.dispose(); pmrem.dispose()
      env.traverse((o) => { const m = o as Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as MeshBasicMaterial).dispose() } })
    }
  }, [gl, scene, dark, invalidate])
  return null
}
