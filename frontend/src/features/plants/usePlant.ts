import { useQuery } from '@tanstack/react-query'
import { service } from '@/services'
import type { DevicePlant, IdentificationState } from '@/types/api'

export const devicePlantKey = (deviceId: string | undefined) => ['device-plant', deviceId] as const
export const plantHistoryKey = (deviceId: string) => ['plant-history', deviceId] as const

export const useDevicePlant = (deviceId: string | undefined) =>
  useQuery({
    queryKey: devicePlantKey(deviceId),
    queryFn: () => service.getDevicePlant(deviceId!),
    enabled: !!deviceId,
    refetchInterval: 30_000,
  })

export const identificationLabel: Record<IdentificationState, string> = {
  TENTATIVA: 'Tentativa',
  NO_CONFIRMADA: 'Sin confirmar',
  CONFIRMADA: 'Confirmada por el usuario',
}

export const plantName = (plant: DevicePlant) => plant.custom_name ?? plant.species_name ?? 'Planta sin identificar'
