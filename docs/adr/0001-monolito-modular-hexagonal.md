# ADR-0001 — Monolito modular de inspiración hexagonal
**Estado:** aceptada. Un solo proceso FastAPI con capas `domain` → `application` → `infrastructure/api`.
Las dependencias apuntan hacia el dominio; adaptadores y persistencia se sustituyen sin tocar las reglas.
**Alternativas descartadas:** microservicios (coste operativo sin beneficio a esta escala).
