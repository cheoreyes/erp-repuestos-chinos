/* Atiende una llamada de la pantalla: { fn, args } → { ok, valor } o { ok: false, error }.
   Es lo mismo que hacía google.script.run: solo se pueden llamar las funciones públicas del ERP
   que usan las pantallas (lista «permitidas», armada por servidor/armar.js). */

export async function atender(motor, cuerpo, permitidas) {
  const fn = cuerpo && cuerpo.fn, args = cuerpo && cuerpo.args;
  if (typeof fn !== 'string' || !/^[a-zA-Z][a-zA-Z0-9]*$/.test(fn) || !permitidas.has(fn)) return { ok: false, error: 'Operación no permitida: ' + fn };
  if (!Array.isArray(args)) return { ok: false, error: 'Llamada inválida.' };
  const texto = JSON.stringify(args);
  try {
    // Primera vez: aún no hay usuarios → se instala (crea las tablas que falten y el usuario admin con clave temporal).
    // Se mira USUARIOS y no _tablas: otras operaciones pueden haber creado alguna tabla antes de instalar.
    if (fn === 'login' && !motor.instalado) {
      const t = await motor.driver.consulta(`select to_regclass('erp.usuarios') is not null as hay`);
      const n = t[0].hay ? await motor.driver.consulta('select count(*)::int as n from erp.usuarios') : [{ n: 0 }];
      if (Number(n[0].n) === 0) await motor.ejecutar('instalar', ev => ev('instalar')());
      motor.instalado = true;
    }
    const valor = await motor.ejecutar(fn, ev => {
      const f = ev(fn);
      if (typeof f !== 'function') throw new Error('Operación no permitida: ' + fn);
      return f.apply(null, JSON.parse(texto)); // copia nueva en cada intento
    });
    return { ok: true, valor: valor === undefined ? null : valor };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).replace(/^Exception: /, '') };
  }
}

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
