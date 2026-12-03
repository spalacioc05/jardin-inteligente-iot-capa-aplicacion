/** Ensamble del montaje: cada pieza es un objeto 3D independiente con id estable (`TwinPart`) y puede sustituirse por un GLB. */
import { ElectronicsBox } from './ElectronicsBox'
import { ESP32Model } from './ESP32Model'
import { GlbOrProcedural } from './GlbModel'
import { IrrigationPump } from './IrrigationPump'
import { IrrigationTube } from './IrrigationTube'
import { BuzzerModel, LedsModel } from './IndicatorModels'
import { LightingSystem } from './LightingSystem'
import { PlantModel } from './PlantModel'
import { RelayModule } from './RelayModule'
import { Dht11Sensor, LdrSensor, SoilProbe, UltrasonicSensor } from './SensorModels'
import { BaseModel, ColumnModel, TrayModel } from './StructureModel'
import { TwinPart } from './TwinPart'
import { WaterTank } from './WaterTank'

export function GardenModel() {
  return (
    <group>
      <TwinPart id="base"><GlbOrProcedural id="base"><BaseModel /></GlbOrProcedural></TwinPart>
      <TwinPart id="bandeja"><GlbOrProcedural id="bandeja"><TrayModel /></GlbOrProcedural></TwinPart>
      <TwinPart id="planta"><GlbOrProcedural id="planta"><PlantModel /></GlbOrProcedural></TwinPart>
      <TwinPart id="sustrato"><GlbOrProcedural id="sustrato"><SoilProbe /></GlbOrProcedural></TwinPart>
      <TwinPart id="dht11"><GlbOrProcedural id="dht11"><Dht11Sensor /></GlbOrProcedural></TwinPart>
      <TwinPart id="columna"><GlbOrProcedural id="columna"><ColumnModel /></GlbOrProcedural></TwinPart>
      <TwinPart id="iluminacion"><GlbOrProcedural id="iluminacion"><LightingSystem /></GlbOrProcedural></TwinPart>
      <TwinPart id="ldr"><GlbOrProcedural id="ldr"><LdrSensor /></GlbOrProcedural></TwinPart>
      <TwinPart id="caja"><GlbOrProcedural id="caja"><ElectronicsBox /></GlbOrProcedural></TwinPart>
      <TwinPart id="esp32"><GlbOrProcedural id="esp32"><ESP32Model /></GlbOrProcedural></TwinPart>
      <TwinPart id="rele"><GlbOrProcedural id="rele"><RelayModule /></GlbOrProcedural></TwinPart>
      <TwinPart id="leds"><GlbOrProcedural id="leds"><LedsModel /></GlbOrProcedural></TwinPart>
      <TwinPart id="buzzer"><GlbOrProcedural id="buzzer"><BuzzerModel /></GlbOrProcedural></TwinPart>
      <TwinPart id="tanque"><GlbOrProcedural id="tanque"><WaterTank /></GlbOrProcedural></TwinPart>
      <TwinPart id="ultrasonico"><GlbOrProcedural id="ultrasonico"><UltrasonicSensor /></GlbOrProcedural></TwinPart>
      <TwinPart id="bomba"><GlbOrProcedural id="bomba"><IrrigationPump /></GlbOrProcedural></TwinPart>
      <TwinPart id="manguera"><GlbOrProcedural id="manguera"><IrrigationTube /></GlbOrProcedural></TwinPart>
    </group>
  )
}
