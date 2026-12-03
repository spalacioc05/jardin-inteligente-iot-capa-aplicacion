# ADR-0006 — Supabase: RLS, clave pública en el navegador y clave secreta sólo en el puente
**Estado:** aceptada. El navegador usa la clave *publishable* y RLS; el puente usa la clave *secret* por variable de
entorno (nunca `VITE_*`). El historial git no debe contener secretos. Ver también [ADR-0010](0010-rpc-en-lugar-de-edge-functions.md).
