import { env } from '@/lib/env'
import type { GardenService } from '@/types/service'
import { cloudService } from './cloudService'
import { localService } from './localService'

/** Adaptador de servicios: misma interfaz para el backend local y para Supabase. */
export const service: GardenService = env.dataSource === 'cloud' ? cloudService : localService
