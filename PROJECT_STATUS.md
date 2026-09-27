# Estado del proyecto — Before the Bounce

Última actualización: 27 de septiembre de 2026.

## Producto actual

La aplicación web React/FastAPI es la única interfaz del proyecto. Permite elegir partido y tiro, reproducir la jugada real, ejecutar simulaciones de rebote, modificar roles y diseñar escenarios contrafactuales sobre una media pista interactiva.

## Trabajo completado en esta iteración

- Se añadió la pestaña `Play designer` junto a `Real play` y `Simulations`.
- El tirador se puede arrastrar libremente; la evidencia histórica se evalúa en celdas espaciales de 0,75 m.
- Al cambiar el tiro se recalculan su valor de 2/3 puntos, mapa de caída, asignaciones, probabilidad de acierto, probabilidad de rebote ofensivo y puntos esperados con segunda oportunidad.
- La comparación muestra puntos esperados sin rebote, valor añadido del rebote y diferencia frente a la posición observada.
- El partido seleccionado se excluye de las estimaciones locales para evitar fuga de información.
- La UI se simplificó: se eliminó el bloque visible de `Evidence strength` y se presentan como KPIs equivalentes los puntos esperados y `P(OREB | miss)`.
- El defensor de closeout es el defensor realmente más próximo al tirador en el momento del lanzamiento, no necesariamente el emparejamiento nominal.
- El closeout escala con la distancia al aro. Su sesgo lateral se reduce progresivamente hacia el centro y se refleja al pasar a la esquina contraria.
- El closeout permanece dentro de los límites de la pista.
- Se amplió el diseñador para mover manualmente a cualquier atacante o defensor.
- Cada posición manual reconstruye la geometría de lanzamiento, distancias, emparejamientos, fricción defensiva, rutas recomendadas, probabilidad de rebote y valor esperado.
- Mientras el closeout no se toque, sigue automáticamente al tirador. Al moverlo manualmente queda fijado por el usuario aunque después se vuelva a mover al tirador.
- Los cuatro atacantes no tiradores se emparejan de forma exclusiva con su defensor primario, priorizando el matchup observado y usando una asignación global por distancia como respaldo.
- Al mover un atacante no tirador, su defensor mantiene automáticamente el vector observado respecto a él y permanece dentro de la media pista. Si el usuario mueve ese defensor manualmente, el override prevalece y deja de seguir.
- `Reset scenario` restaura a la vez el tiro y todas las posiciones manuales.
- Se corrigió el orden de capas SVG para poder agarrar al closeout incluso cuando está muy cerca del tirador.
- `Get back` ya no usa carriles fijos: identifica amenazas de salida distintas con información disponible en el lanzamiento y acerca a cada jugador a una posición de seguridad alcanzable.
- Cada asignación explica visualmente su motivo: cobertura de caída, fricción defensiva, mantenimiento de espacios o cierre de una amenaza de transición.
- Se añadieron reglas responsive específicas para apilar vídeo/recomendación y simulación/información sin recortar el contenido.

## Decisiones metodológicas importantes

- Las recomendaciones son contrafactuales asociativos, no efectos causales.
- La posición exacta del puntero es libre, pero la muestra histórica se agrupa en celdas pequeñas para evitar una falsa precisión punto a punto.
- Reducir el ángulo lateral del closeout hace imposible mantener exactamente las dos distancias de un triángulo rígido. El cálculo equilibra la distancia al tirador y al aro; en la esquina contraria conserva el reflejo exacto.
- La comparación base siempre es la jugada observada. Las posiciones manuales solo afectan al escenario diseñado.
- Los roles siguen siendo mutuamente excluyentes (`rebound`, `hold`, `retreat`) y se mantienen como máximo cuatro reboteadores.
- No se incorpora altura ni información externa. También se descarta de momento un rating de reboteador por jugador: diez partidos de equipos casi siempre distintos no permiten separar talento, rol y oportunidad con suficiente credibilidad.

## Validación realizada

- Suite Python completa: 20 pruebas superadas antes de añadir la edición multiposición.
- Pruebas específicas del diseñador ampliadas posteriormente: 10 superadas.
- Pruebas de presentación: 7 superadas.
- Compilación TypeScript/Vite superada después de la edición multiposición y de la corrección de capas.
- Suite final: 25 pruebas Python y 7 pruebas de presentación superadas; compilación de producción correcta.
- Seguimiento múltiple de defensores: 13 pruebas específicas del diseñador superadas y comprobación visual con un atacante no tirador (`1 manual · 1 following`).
- Validación visual en Chrome:
  - misma esquina: sesgo hacia dentro;
  - centro: closeout frontal;
  - esquina contraria: sesgo reflejado;
  - movimiento de un atacante con recálculo;
  - movimiento manual de Okeke;
  - movimiento posterior del tirador conservando el closeout manual;
  - reset integral del escenario.

## Credibilidad y validación completadas

- Se añadieron rangos de soporte del 90% para `P(make)` y `P(OREB | miss)` mediante una aproximación de Wilson sobre el tamaño efectivo de muestra.
- El rango se propaga de forma conservadora al valor esperado de la posesión.
- Los rangos permanecen disponibles en el API para auditoría, pero se retiraron del panel principal para reducir carga visual; no son intervalos causales ni capturan toda la incertidumbre del modelo.
- Se amplió `scripts/validate.py` con baselines reproducibles y salida JSON.
- Se añadió `GET /api/validation` y una tarjeta visible de validación leave-one-game-out.
- Resultado ponderado sobre 655 tiros y 10 partidos excluidos por turnos:
  - choice log loss: 2,242 frente a 2,485 uniforme;
  - top-one del reboteador: 16,5% frente a 8,3% uniforme;
  - Brier de rebote ofensivo: 0,217 frente a 0,223 usando la prevalencia del conjunto de entrenamiento.
- La comunicación deja claro que la mejora de calibración de OREB es modesta y que la muestra pública es pequeña.

## Siguientes pasos previstos

1. Completar la revisión visual final y la suite completa después de los últimos cambios.
2. Revisar el diff completo y mantener fuera cualquier artefacto generado o dato crudo.
3. Commit y push al repositorio solicitado.

## Archivos principales de esta iteración

- `src/beforethebounce/designer.py`
- `backend/main.py`
- `frontend/src/PlayDesigner.tsx`
- `frontend/src/App.tsx`
- `frontend/src/api.ts`
- `frontend/src/types.ts`
- `frontend/src/styles.css`
- `tests/test_designer.py`
- `README.md`
