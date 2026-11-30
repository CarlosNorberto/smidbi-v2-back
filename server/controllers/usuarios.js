const md = require('../models');
const { MODULE_KEYS, FULL_ACCESS_ROLES } = require('../auth/modules');
const bcrypt = require('bcrypt');
// Los hashes se generan como "$2a$" (no "$2b$", el valor por defecto de `bcrypt`): la app antigua comparte la tabla
// `usuarios` y su librería (bcrypt-nodejs) no puede verificar "$2b$", así que esos usuarios no podían entrar en ella.
const HASH_VERSION = 'a';
const { Op } = require('sequelize');
const Sequelize = require('sequelize');

const getAll = async (req, res) => {
    try {
        const { attributes, active, include_hidden } = req.query;
        const usuarioAttributes = ['id', 'nombre', 'email', 'activo'];
        if (attributes) {
            usuarioAttributes.push(...attributes.split(','));
        }
        const where = {};
        if (active !== undefined) {
            where.activo = active === 'true';
        }
        let usuarios = await md.usuarios.scope('withRole').findAll({
            where: where,
            attributes: usuarioAttributes,
            order: [['nombre', 'ASC']],
        });

        // El rol 'hidden' nunca aparece salvo que quien pida la lista sea
        // superadmin Y pida explícitamente verlo (`include_hidden=true`) —
        // así la tabla de administración de usuarios lo puede mostrar, pero
        // ningún dropdown de "seleccionar usuario" (responsable, reviewer,
        // etc.) lo ofrece nunca, sin importar el rol de quien esté mirando.
        const puedeVerOcultos = include_hidden === 'true' && req.user.role?.rol === 'superadmin';
        if (!puedeVerOcultos) {
            usuarios = usuarios.filter((u) => u.role?.rol !== 'hidden');
        }

        // Los módulos (como lista de nombres) solo los ve quien administra usuarios: esta lista también alimenta los
        // selectores de responsable de otras pantallas.
        const showModules = FULL_ACCESS_ROLES.includes(req.user.role?.rol);
        res.status(200).json(usuarios.map((u) => {
            const { modules, ...data } = u.toJSON();
            return showModules ? { ...data, modules: (modules ?? []).map((m) => m.modulo) } : data;
        }));
    } catch (error) {
        res.status(500).json({ message: `Error al obtener los usuarios: ${error.message}` });
    }
}

// Roles que solo un superadmin puede asignar, y cuyos usuarios solo un superadmin puede modificar: 'superadmin' (si no,
// un admin podría darse ese rol a sí mismo, o cambiarle la contraseña a un superadmin) y 'hidden' (de pruebas).
const SUPERADMIN_ONLY_ROLES = ['superadmin', 'hidden'];

// Roles que se pueden asignar desde la pantalla de usuarios. 'superadmin' y 'hidden' solo se ofrecen a un superadmin.
// La pantalla identifica cada rol por su nombre (`rol`), no por su id: los ids cambian entre entornos.
const getRoles = async (req, res) => {
    try {
        let roles = await md.roles.findAll({
            where: { activo: true },
            attributes: ['id', 'rol', 'descripcion'],
            order: [['id', 'ASC']],
            raw: true,
        });
        if (req.user.role?.rol !== 'superadmin') {
            roles = roles.filter((role) => !SUPERADMIN_ONLY_ROLES.includes(role.rol));
        }
        res.status(200).json(roles);
    } catch (error) {
        res.status(500).json({ message: `Error al obtener los roles: ${error.message}` });
    }
}

const saveUpdate = async (req, res) => {
    try {
        let { id, nombre, usuario, email, time_zone, password, activo, role_id, phone } = req.body;
        // Módulos asignados (ver auth/modules.js). Si no viene, no se tocan. Se valida antes de escribir nada.
        let { modules } = req.body;
        if (modules !== undefined && modules !== null) {
            if (!Array.isArray(modules) || modules.some((key) => !MODULE_KEYS.includes(key))) {
                return res.status(400).json({ message: 'La lista de módulos no es válida.' });
            }
            modules = [...new Set(modules)];
        } else {
            modules = undefined;
        }
        let usuarioRecord;
        // Espacios al inicio/fin del nombre de usuario harían que el login no lo encuentre.
        nombre = typeof nombre === 'string' ? nombre.trim() : nombre;
        usuario = typeof usuario === 'string' ? usuario.trim() : usuario;
        email = typeof email === 'string' ? email.trim() : email;
        if(!nombre || !usuario || !email) {
            return  res.status(400).json({ message: 'Nombre, usuario y email son campos obligatorios.' });
        }
        if (id) {
            usuarioRecord = await md.usuarios.findByPk(id);
        }
        // Nombre de usuario nuevo (o cambiado): solo letras minúsculas. Los usuarios antiguos con mayúsculas
        // se pueden seguir guardando mientras no les cambien el nombre de usuario.
        if ((!usuarioRecord || usuarioRecord.usuario !== usuario) && !/^[a-z]+$/.test(usuario)) {
            return res.status(400).json({ message: 'El nombre de usuario solo puede contener letras minúsculas, sin espacios ni números.' });
        }
        // El nombre de usuario debe ser único entre los usuarios ACTIVOS (sin distinguir mayúsculas): con dos iguales
        // el login no sabría a cuál corresponde la contraseña. Un usuario inactivo no bloquea el nombre.
        const willBeActive = activo === undefined || activo === null ? (usuarioRecord ? usuarioRecord.activo : true) : activo !== false && activo !== 'false';
        if (willBeActive) {
            const duplicated = await md.usuarios.findOne({
                where: {
                    [Op.and]: [
                        Sequelize.where(Sequelize.fn('lower', Sequelize.col('usuario')), usuario.toLowerCase()),
                        { activo: true },
                        ...(usuarioRecord ? [{ id: { [Op.ne]: usuarioRecord.id } }] : []),
                    ],
                },
                attributes: ['id'],
            });
            if (duplicated) {
                return res.status(409).json({ message: `Ya existe un usuario activo con el nombre de usuario "${usuario}". Elija otro.` });
            }
        }
        // Los roles "superadmin" y "oculto" (para pruebas) solo los puede asignar, o modificar a quien los tenga, un
        // superadmin. Se responde 400 y no 403: el cliente HTTP manda al inicio de sesión ante un 403.
        const requesterIsSuperAdmin = req.user?.role?.rol === 'superadmin';
        if (!requesterIsSuperAdmin) {
            const restricted = await md.roles.findAll({ where: { rol: SUPERADMIN_ONLY_ROLES }, attributes: ['id'], raw: true });
            const restrictedIds = restricted.map((role) => role.id);
            if (restrictedIds.includes(Number(role_id)) || (usuarioRecord && restrictedIds.includes(usuarioRecord.role_id))) {
                return res.status(400).json({ message: 'No tiene permisos para asignar o modificar ese rol.' });
            }
        }
        // Al editar, la contraseña en blanco significa "no cambiarla". El formulario envía `password: ''`: si eso llegara al
        // update se guardaría vacía y el usuario ya no podría entrar (en ninguna de las dos apps).
        if (password){
            const salt = await bcrypt.genSalt(10, HASH_VERSION);
            password = await bcrypt.hash(password, salt);
        } else if (!usuarioRecord) {
            return res.status(400).json({ message: 'La contraseña es obligatoria para un usuario nuevo.' });
        } else {
            password = undefined;
        }
        if (!role_id) {
            // Rol por defecto: 'user', el más restringido. Se busca por nombre porque el id cambia entre entornos.
            const defaultRole = await md.roles.findOne({ where: { rol: 'user' }, attributes: ['id'], raw: true });
            role_id = defaultRole ? defaultRole.id : 2;
        }
        // Teléfono (WhatsApp) para los avisos de tareas: se guarda como "+<código país><número>" o vacío.
        if (phone !== undefined) {
            const digits = String(phone ?? '').replace(/\D/g, '').replace(/^00/, '');
            if (digits && !/^\d{8,15}$/.test(digits)) {
                return res.status(400).json({ message: 'El teléfono no es válido: use el número con código de país (ej. +591 ...).' });
            }
            phone = digits ? `+${/^[67]\d{7}$/.test(digits) ? `591${digits}` : digits}` : null;
        }
        // admin y superadmin tienen todos los módulos: lo que venga en `modules` no se guarda (y lo que ya tuvieran se
        // conserva, para que vuelva a valer si dejan de ser administradores).
        if (modules !== undefined) {
            const role = await md.roles.findByPk(role_id, { attributes: ['rol'] });
            if (role && FULL_ACCESS_ROLES.includes(role.rol)) modules = undefined;
        }
        // El usuario y sus módulos se guardan juntos: si algo falla no queda a medias.
        await md.sequelize.transaction(async (transaction) => {
            if (usuarioRecord) {
                let usuario_modificacion = req.user ? req.user.id : null;
                await usuarioRecord.update({ nombre, usuario, email, time_zone, ...(password && { password }), activo, usuario_modificacion, role_id, ...(phone !== undefined && { phone }) }, { transaction });
            } else {
                let usuario_creacion = req.user ? req.user.id : null;
                usuarioRecord = await md.usuarios.create({ nombre, usuario, email, time_zone, password, activo, usuario_creacion, role_id, phone }, { transaction });
            }
            if (modules !== undefined) {
                // Solo se quita y se agrega lo que cambió (así cada fila conserva desde cuándo la tiene).
                const current = await md.usuarios_modulos.findAll({ where: { usuario_id: usuarioRecord.id }, transaction });
                const currentKeys = current.map((m) => m.modulo);
                for (const row of current) {
                    if (!modules.includes(row.modulo)) await row.destroy({ transaction });
                }
                for (const modulo of modules.filter((key) => !currentKeys.includes(key))) {
                    await md.usuarios_modulos.create({ usuario_id: usuarioRecord.id, modulo }, { transaction });
                }
            }
        });
        res.status(200).json(usuarioRecord);
    } catch (error) {
        res.status(500).json({ message: `Error al guardar el usuario: ${error.message}` });
    }
}

const changePassword = async (req, res) => {
    try {
        const { id } = req.params;
        const { currentPassword, newPassword } = req.body;
        const usuarioRecord = await md.usuarios.findByPk(id);
        if (!usuarioRecord) {
            return res.status(404).json({ message: 'Usuario no encontrado.' });
        }
        const isMatch = await bcrypt.compare(currentPassword, usuarioRecord.password);
        if (!isMatch) {
            return res.status(400).json({ message: 'La contraseña actual es incorrecta.' });
        }
        const salt = await bcrypt.genSalt(10, HASH_VERSION);
        const hashedPassword = await bcrypt.hash(newPassword, salt);
        await usuarioRecord.update({ password: hashedPassword });
        res.status(200).json({ message: 'Contraseña actualizada correctamente.' });
    } catch (error) {
        res.status(500).json({ message: `Error al cambiar la contraseña: ${error.message}` });
    }
}

module.exports = {
    getAll,
    getRoles,
    saveUpdate,
    changePassword,
};