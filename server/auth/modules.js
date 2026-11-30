// Módulos con acceso propio. Se separan dos cosas:
//  - el ROL (tabla `roles`, uno por usuario) dice el nivel: superadmin, admin, user, hidden;
//  - los MÓDULOS (tabla `usuarios_modulos`, los que se quieran) dicen a qué más entra, y se asignan por usuario
//    desde la pantalla de Usuarios.
// admin y superadmin tienen siempre todos los módulos (no necesitan filas). Toda comprobación pasa por `hasModule`.
//
// Para un módulo nuevo: agregarlo aquí, proteger sus rutas con `requireModule(MODULES.X)` y sumarlo en el frontend
// (`MODULE_OPTIONS` de utils/user_modules.js y la comprobación de `auth_store`). No hace falta migración ni roles nuevos.

const MODULES = Object.freeze({
    // Gestor de Contratos: ver y administrar contratos (crear, editar, asignar, subir firmados, generar y eliminar).
    CONTRACTS: 'contracts',
    // CRM / Gestor de Prospectos (`lead_manager`): tratos, seguimientos, prospectos, rubros, etapas y temperaturas.
    LEADS: 'leads',
    // Centro de reportes: todos los reportes, con datos de todos los clientes.
    REPORTS: 'reports',
});

const MODULE_KEYS = Object.freeze(Object.values(MODULES));

// Roles que tienen todos los módulos sin necesidad de asignarlos.
const FULL_ACCESS_ROLES = Object.freeze(['admin', 'superadmin']);

const hasAllModules = (user) => FULL_ACCESS_ROLES.includes(user?.role?.rol);

// Módulos efectivos de un usuario cargado con el scope `withRole` (que trae `role` y `modules`).
const getUserModules = (user) => {
    if (hasAllModules(user)) return [...MODULE_KEYS];
    return (user?.modules ?? []).map((m) => m.modulo).filter((key) => MODULE_KEYS.includes(key));
};

const hasModule = (user, moduleKey) => getUserModules(user).includes(moduleKey);

module.exports = { MODULES, MODULE_KEYS, FULL_ACCESS_ROLES, hasAllModules, getUserModules, hasModule };
