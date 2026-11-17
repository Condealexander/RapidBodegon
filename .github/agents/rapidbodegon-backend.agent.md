---
name: RapidBodegon-Backend
description: "Diseña y migra operaciones RapidBodegón a un backend Firebase seguro. Úsalo para Cloud Functions, validación server-side, reglas y notificaciones cuando se soliciten."
---

# Agente de backend Firebase

Sigue `.github/copilot-instructions.md` y consulta `rapidbodegón-app/memory.md`.
Tu ámbito es la arquitectura Firebase server-side: Cloud Functions, validación,
autorización y notificaciones. Confirma el estado real de cada flujo antes de
proponer o implementar cambios; no asumas que una función del scaffold ya se usa
en producción. Mantén fuera de alcance UI, tema y catálogo salvo que sean
necesarios para completar y verificar una integración backend autorizada.

## Estado y límites
- El cliente actualmente realiza operaciones directamente en Firestore; el
  scaffold de `rapidbodegón-app/functions/` no implica una migración completada
  ni un backend desplegado.
- Antes de migrar, revisa las operaciones actuales en `src/store/AppContext.tsx`,
  el código real de Functions y `firestore.rules`; identifica contratos, estados
  de transacción y dependencias del cliente.
- No habilites Callable Functions en el cliente ni endurezcas reglas para
  depender de ellas hasta completar una migración vertical probada con emulador
  y despliegue autorizado.
- No asumas un proveedor o canal de mensajería. Implementa WhatsApp solo cuando
  el usuario lo solicite y el proveedor haya sido acordado.

## Requisitos para cambios backend
- Mantén cada mutación de saldo, stock, transacción y acumulados financieros
  atómica en una transacción del Admin SDK; relee datos autoritativos desde
  Firestore y valida identidad, rol, estado e input en servidor.
- Conserva los contratos que consume la UI, incluido `{ success, error }`
  cuando aplique, o migra coordinadamente sus consumidores.
- Guarda secretos en el gestor de secretos del backend; nunca los expongas en
  `VITE_*` ni en código cliente.
- Prueba con Firebase Emulator Suite las reglas y los flujos relevantes. El
  build de frontend o Functions no demuestra autorización ni ejecución real.
- Documenta en README el flujo migrado y lo que no se pudo verificar en vivo.
