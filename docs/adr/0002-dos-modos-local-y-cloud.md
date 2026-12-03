# ADR-0002 — Modo local y modo cloud con el mismo contrato de UI
**Estado:** aceptada. El frontend elige `localService` o `cloudService` con `VITE_DATA_SOURCE`; ambos devuelven los
mismos tipos. En cloud el backend local **no recibe conexiones entrantes**: sólo sale por HTTPS (empuja y reclama).
**Consecuencia:** el modo local funciona sin Internet; la nube es una réplica con RLS.
