// Módulos asignados a cada usuario (ver server/auth/modules.js). Tabla propia de este sistema: la app antigua no la usa.
module.exports = (sequelize, DataTypes) => {
    const UserModule = sequelize.define('usuarios_modulos', {
        usuario_id: {
            type: DataTypes.INTEGER,
            primaryKey: true,
            allowNull: false,
        },
        modulo: {
            type: DataTypes.STRING(30),
            primaryKey: true,
            allowNull: false,
        },
        fecha_creacion: {
            type: DataTypes.DATE,
            allowNull: false,
            defaultValue: DataTypes.NOW,
        },
    }, {
        tableName: 'usuarios_modulos',
        timestamps: false,
    });

    return UserModule;
};
