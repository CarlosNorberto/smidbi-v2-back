'use strict';

// Contraseñas de usuarios: pasa los hashes "$2b$" (los que generaba el sistema nuevo) a "$2a$".
//
// La app antigua comparte la tabla `usuarios` y verifica con bcrypt-nodejs, que solo entiende "$2a$": quien fue creado o
// cambió su contraseña en el sistema nuevo no podía entrar en la antigua ("Acceso denegado"). Los dos formatos calculan
// lo mismo para contraseñas de hasta 72 bytes, así que solo cambia el prefijo: nadie tiene que cambiar su contraseña y
// el sistema nuevo sigue verificándolas. Los hashes que ya son "$2a$" (y cualquier otro valor) no se tocan.
//
// El patrón exige un hash bcrypt completo (60 caracteres) para no alterar ningún otro texto que empezara igual.
// Es idempotente. Desde este cambio el sistema nuevo ya genera "$2a$" (ver controllers/usuarios.js).

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(
      `UPDATE usuarios
          SET password = '$2a$' || substring(password from 5)
        WHERE left(password, 4) = '$2b$' AND length(password) = 60;`,
    );
  },

  // No se revierte: "$2a$" lo verifican los dos sistemas, volver a "$2b$" solo rompería el acceso a la app antigua.
  async down() {},
};
