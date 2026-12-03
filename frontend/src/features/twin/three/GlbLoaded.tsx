/** Carga un GLB con `useGLTF` (chunk aparte: solo se descarga si `GLB_MODELS` declara alguna pieza). */
import { useGLTF } from '@react-three/drei'

export default function GlbLoaded({ url }: { url: string }) {
  // sin Draco: el decodificador por defecto se descarga de un CDN y aquí no hay recursos externos
  const gltf = useGLTF(url, false)
  return <primitive object={gltf.scene.clone(true)} />
}
