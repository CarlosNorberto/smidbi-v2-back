'use strict';

// Asignador de módulos: tabla `usuarios_modulos` (un usuario puede tener varios) en lugar de un rol por cada
// combinación. Ver server/auth/modules.js.
//
// Convierte a los usuarios que tenían un rol "de módulo" sin que nadie pierda acceso: quedan con el rol 'user' (en todo
// lo demás esos roles ya se comportaban como 'user') más sus módulos. Esos roles NO se borran: quedan inactivos, así ya
// no se ofrecen en la pantalla de usuarios. La tabla es nueva y no se modifica ninguna columna de `usuarios`, que
// también usa la app antigua (que no usa `roles`). Todo va en una transacción.

const ROLE_MODULES = [
  ['contracts', 'contracts'],
  ['leads', 'leads'],
  ['contracts_leads', 'contracts'],
  ['contracts_leads', 'leads'],
  ['reports', 'reports'],
];
const MODULE_ROLES = [...new Set(ROLE_MODULES.map(([role]) => role))];
const sqlList = (values) => values.map((v) => `'${v}'`).join(', ');

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const run = (sql) => queryInterface.sequelize.query(sql, { transaction });

      await queryInterface.createTable('usuarios_modulos', {
        usuario_id: {
          type: Sequelize.INTEGER,
          allowNull: false,
          primaryKey: true,
          references: { model: 'usuarios', key: 'id' },
          onDelete: 'CASCADE',
          onUpdate: 'CASCADE',
        },
        modulo: { type: Sequelize.STRING(30), allowNull: false, primaryKey: true },
        fecha_creacion: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
      }, { transaction });

      const [userRole] = await run(`SELECT id FROM roles WHERE rol = 'user' LIMIT 1;`);
      if (userRole.length === 0) throw new Error("No existe el rol 'user': no se puede convertir a los usuarios.");

      const pairs = ROLE_MODULES.map(([role, modulo]) => `('${role}', '${modulo}')`).join(', ');
      await run(`
        INSERT INTO usuarios_modulos (usuario_id, modulo)
        SELECT u.id, m.modulo
          FROM usuarios u
          JOIN roles r ON r.id = u.role_id
          JOIN (VALUES ${pairs}) AS m(rol, modulo) ON m.rol = r.rol;`);

      await run(`
        UPDATE usuarios
           SET role_id = (SELECT id FROM roles WHERE rol = 'user' LIMIT 1)
         WHERE role_id IN (SELECT id FROM roles WHERE rol IN (${sqlList(MODULE_ROLES)}));`);

      await run(`UPDATE roles SET activo = false WHERE rol IN (${sqlList(MODULE_ROLES)});`);
    });
  },

  // Vuelve a los roles por módulo. Con un solo rol por usuario no se pueden representar todas las combinaciones: quien
  // tenga contratos y prospectos queda con 'contracts_leads'; si además tenía reportes, se pierde ese último.
  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const run = (sql) => queryInterface.sequelize.query(sql, { transaction });
      await run(`UPDATE roles SET activo = true WHERE rol IN (${sqlList(MODULE_ROLES)});`);

      const has = (modulo) => `EXISTS (SELECT 1 FROM usuarios_modulos um WHERE um.usuario_id = u.id AND um.modulo = '${modulo}')`;
      const assign = (role, condition) => run(`
        UPDATE usuarios u
           SET role_id = r.id
          FROM roles r
         WHERE r.rol = '${role}'
           AND u.role_id = (SELECT id FROM roles WHERE rol = 'user' LIMIT 1)
           AND ${condition};`);
      await assign('contracts_leads', `${has('contracts')} AND ${has('leads')}`);
      await assign('contracts', has('contracts'));
      await assign('leads', has('leads'));
      await assign('reports', has('reports'));

      await queryInterface.dropTable('usuarios_modulos', { transaction });
    });
  },
};
