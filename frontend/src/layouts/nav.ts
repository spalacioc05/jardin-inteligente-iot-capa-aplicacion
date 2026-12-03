import {
  type LucideIcon, Activity, Bell, BellRing, Boxes, ChartLine, ChartScatter, Droplets, Leaf, Cpu, FileText, FlaskConical, LayoutDashboard, Power, Settings2, Sparkles, Sprout, History, Stethoscope, Wrench,
} from 'lucide-react'

export interface NavItem { to: string; label: string; icon: LucideIcon; end?: boolean }
export const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  { title: 'Operación', items: [
    { to: '/', label: 'Resumen', icon: LayoutDashboard, end: true },
    { to: '/gemelo', label: 'Gemelo digital', icon: Boxes },
    { to: '/mi-planta', label: 'Mi planta', icon: Sprout },
    { to: '/monitoreo', label: 'Monitorización', icon: Activity },
    { to: '/control', label: 'Control manual', icon: Power },
    { to: '/configuracion', label: 'Configuración', icon: Settings2 },
  ] },
  { title: 'Inteligencia', items: [
    { to: '/inteligencia', label: 'Centro de inteligencia', icon: Sparkles },
    { to: '/linea-de-tiempo', label: 'Línea de tiempo', icon: History },
    { to: '/diagnostico', label: 'Diagnóstico de datos', icon: Stethoscope },
    { to: '/laboratorio', label: 'Laboratorio virtual', icon: FlaskConical },
    { to: '/historico', label: 'Históricos', icon: ChartLine },
    { to: '/analisis', label: 'Análisis avanzado', icon: ChartScatter },
    { to: '/riego', label: 'Análisis de riego', icon: Droplets },
    { to: '/sostenibilidad', label: 'Sostenibilidad', icon: Leaf },
  ] },
  { title: 'Gestión', items: [
    { to: '/alertas', label: 'Alertas y eventos', icon: Bell },
    { to: '/notificaciones', label: 'Notificaciones', icon: BellRing },
    { to: '/mantenimiento', label: 'Mantenimiento', icon: Wrench },
    { to: '/informes', label: 'Informes', icon: FileText },
    { to: '/dispositivos', label: 'Dispositivos', icon: Cpu },
  ] },
]
export const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items)

