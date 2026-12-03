import {
  AlertOctagon, ArrowRightLeft, Ban, Bell, Droplets, Lightbulb, LightbulbOff, ShieldAlert, Settings2, SignalHigh,
  SignalLow, TriangleAlert, Wrench, CircleCheck, CircleStop, Info, type LucideIcon,
} from 'lucide-react'
import type { EventType, Severity } from '@/types/api'

export const EVENT_META: Record<EventType, { label: string; icon: LucideIcon; group: string }> = {
  TANK_EMERGENCY: { label: 'Emergencia de tanque', icon: AlertOctagon, group: 'Tanque' },
  TANK_WARNING: { label: 'Advertencia de nivel', icon: TriangleAlert, group: 'Tanque' },
  TANK_NORMAL: { label: 'Nivel restablecido', icon: CircleCheck, group: 'Tanque' },
  SENSOR_FAILURE: { label: 'Fallo de sensor', icon: Wrench, group: 'Sensores' },
  SENSOR_RECOVERED: { label: 'Sensor recuperado', icon: CircleCheck, group: 'Sensores' },
  PUMP_START: { label: 'Riego iniciado', icon: Droplets, group: 'Riego' },
  PUMP_STOP: { label: 'Riego detenido', icon: CircleStop, group: 'Riego' },
  LIGHT_ON: { label: 'Iluminación encendida', icon: Lightbulb, group: 'Iluminación' },
  LIGHT_OFF: { label: 'Iluminación apagada', icon: LightbulbOff, group: 'Iluminación' },
  DEVICE_OFFLINE: { label: 'Desconexión', icon: SignalLow, group: 'Conectividad' },
  DEVICE_ONLINE: { label: 'Conexión', icon: SignalHigh, group: 'Conectividad' },
  CONFIG_CHANGE: { label: 'Cambio de parámetros', icon: Settings2, group: 'Configuración' },
  CONFIG_APPLIED: { label: 'Configuración aplicada', icon: CircleCheck, group: 'Configuración' },
  COMMAND_REJECTED: { label: 'Orden rechazada', icon: Ban, group: 'Órdenes' },
  SAFETY_BLOCK: { label: 'Bloqueo de seguridad', icon: ShieldAlert, group: 'Seguridad' },
  SAFETY_INCONSISTENCY: { label: 'Inconsistencia de seguridad', icon: AlertOctagon, group: 'Seguridad' },
  MODE_CHANGE: { label: 'Cambio de modo', icon: ArrowRightLeft, group: 'Control' },
  SYSTEM: { label: 'Sistema', icon: Info, group: 'Sistema' },
}

export const SEVERITY_META: Record<Severity, { label: string; tone: 'neutral' | 'warn' | 'danger'; cls: string }> = {
  info: { label: 'Informativo', tone: 'neutral', cls: 'bg-surface-2 text-ink-2' },
  warning: { label: 'Advertencia', tone: 'warn', cls: 'bg-warn-soft text-warn' },
  critical: { label: 'Crítico', tone: 'danger', cls: 'bg-danger-soft text-danger' },
}

export const EventBell = Bell
