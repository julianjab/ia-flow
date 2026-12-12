/**
 * Las banderas del build. Se leen al llamar (no al importar) para que un test las cambie con
 * `vi.stubEnv` sin recargar el módulo.
 */

/** Los flujos (`/flujos`): detrás de `VITE_FLOWS=1`, apagados por defecto (D4 del lienzo de
 *  eventos, T32). Sin la bandera no hay ruta ni entrada en la navegación; el código sigue. */
export function flowsEnabled(): boolean {
  return import.meta.env.VITE_FLOWS === '1'
}
