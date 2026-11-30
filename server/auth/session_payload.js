const { getUserModules } = require('./modules');

// Datos de la sesión que recibe el frontend (login, GET /auth/me e "Ingresar como"). `modules` son los módulos
// efectivos (admin y superadmin los reciben todos). `impersonator` solo existe mientras un superadmin usa el sistema
// como otro usuario.
const sessionPayload = (user, impersonator = null) => ({
    id: user.id,
    user_name: user.usuario,
    name: user.nombre,
    time_zone: user.time_zone,
    role: user.role?.rol || null,
    modules: getUserModules(user),
    ...(impersonator && { impersonator: { id: impersonator.id, name: impersonator.name } }),
});

module.exports = { sessionPayload };
