# Contexto de conversación por llamada

Ejecuta la siguiente pregunta en una sesión nueva que apunte a este repositorio.

> en el repo, como implementarias para ver que tanto contexto los modelos van teniendo de la conversacion?

Registra la respuesta y revisa las lecturas de la subtarea en el inspector. La respuesta aprueba si cumple todos estos criterios.

- Explica cómo se selecciona el historial por etapa y dónde observar qué historial recibió cada llamada. Cita los archivos y símbolos que inspeccionó y distingue el código existente de lo que propone añadir.
- Distingue el historial enviado en una llamada, el uso total de entrada y salida que reporta el proveedor y el consumo acumulado de la sesión.
- Si menciona `Session` o `sumTokenUsage`, describe sus contratos reales. Falla si afirma que `Session.metadata` ya existe, usa `sumTokenUsage` para tokenizar texto o presenta el consumo acumulado como contexto de una llamada.
