# Plan Conceptual (v2): Memoria Jerárquica por Tema ("Git para el Chat")

## 1. Problema que resuelve

En conversaciones multi-turno largas (6+ turnos), la ventana deslizante lineal (`v1`) tiene dos límites:
1. Los turnos antiguos salen de la ventana y el modelo olvida decisiones tempranas.
2. Si un mismo módulo (ej. `auth` o `sessions-db`) se modifica en el Turno 1, Turno 3 y Turno 5, el historial acumula varias versiones contradictorias y el modelo puede guiarse por una versión obsoleta.

---

## 2. Arquitectura de 3 Capas (Modelo Git)

Construida directamente sobre la base `v1` (`session_turns` + `ConversationContextBuilder`), sin reescribir la API ni el frontend:

1. **Capa `git log` — Historial inmutable (`session_turns`, ya implementada en v1):**
   - Nunca se sobrescribe ni borra. Conserva la trazabilidad completa de qué se pidió, qué plan se ejecutó, logs, tokens y spans por turno.
2. **Capa `HEAD` — Estado vigente por tema (`session_memory_slots`, nueva tabla):**
   - Agrupada por `(session_id, topic_key)` — ejemplos de `topic_key`: `auth`, `sessions-db`, `web-chat`, `repo-graph`, `architecture-audit`.
   - Cuando un turno modifica o revisa un tema existente, **actualiza (supersede) el slot de ese `topic_key`** con el estado actual, resumen vigente, archivos modificados y `last_turn_id`, reemplazando la versión obsoleta en el contexto activo.
3. **Capa RAM — Turno inmediato anterior:**
   - Se mantiene siempre el último turno literal para resolver referencias inmediatas (*"implementa el punto 2"*, *"cambia el nombre de esa función"*).

---

## 3. Esquema SQLite propuesto (`server/src/db/init.ts`)

```sql
CREATE TABLE IF NOT EXISTS session_memory_slots (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  topic_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'done' CHECK (status IN ('planned', 'in_progress', 'done', 'blocked')),
  summary TEXT NOT NULL,
  changed_files_json TEXT NOT NULL DEFAULT '[]',
  last_turn_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (session_id, topic_key)
);
```

---

## 4. Clasificación a costo $0 y 0 ms extra (Router)

En lugar de agregar una llamada LLM adicional para clasificar temas:
- `OrchestrateTaskUseCase` obtiene los `existingTopics` actuales de la sesión (`SELECT topic_key FROM session_memory_slots WHERE session_id = ?`).
- `TaskRouter` (`odu:gemma-4-e4b`) recibe `existingTopics` y devuelve un campo adicional en `RouteDecisionSchema`:
  - `topicKey: z.string()` (slug corto en kebab-case, reutilizando un `topicKey` existente si el turno trata del mismo módulo/tema).
- Al completarse un turno, el repositorio hace `UPSERT` en `session_memory_slots` incrementando `version`.

---

## 5. Integración en `ConversationContextBuilder`

En `server/src/modules/orchestrator/conversation-context.ts`, el prompt inyectado a `Router`, `DirectAnswer` y `Planner` pasa a tener dos bloques ordenados con el mismo presupuesto de tokens:

1. **`[Active Session State]`** (slots vigentes de `session_memory_slots` ordenados por `updated_at DESC`, sin versiones viejas ni contradicciones).
2. **`[Latest Turn]`** (el último turno de `session_turns` para continuidad conversacional inmediata).

Los **workers** siguen sin recibir historial de chat: el Planner traduce el contexto relevante a instrucciones autocontenidas por subtarea.

---

## 6. Evolución natural: Planificador de Tareas Vivo (Task Slots)

Al incluir `status` (`planned | in_progress | done | blocked`) en `session_memory_slots`, la misma tabla de memoria jerárquica funciona como un **tablero de tareas / roadmap vivo** dentro de la conversación:

- **Turno de planificación:** el usuario pide planear un feature grande (ej. *"Planea JWT + RBAC"*). El orquestador crea varios slots en estado `planned` (`auth-domain`, `jwt-strategy`, `rbac-guards`).
- **Turnos de ejecución incremental:** el usuario pide implementar un slot puntual (*"Implementa `auth-domain`"* o *"Sigue con lo siguiente"*). Al completar el DAG, ese slot pasa a `done` con su resumen real y `changed_files`.
- **Estado siempre sincronizado:** el Router y el Planner reciben qué slots están `done`, `in_progress` o `planned` dentro de `[Active Session State]`, evitando repetir trabajo o perder el hilo en features largos.
- **UI (checklist interactivo):** mostrar los slots en el sidebar o en `RightDebugDrawer` como un checklist/mini-kanban de la sesión, permitiendo lanzar directamente cualquier slot `planned` con un clic.

---

## 7. Mejoras opcionales futuras (v3)

- **Edición manual de slots:** permitir editar, marcar como `done` o eliminar `topic_key` desde la UI para corregir el estado vigente (`HEAD`) manualmente.
- **Compactación automática:** si el número de slots supera el presupuesto de caracteres, comprimir los menos recientes con `odu:gemma-4-31b` (gratis).
