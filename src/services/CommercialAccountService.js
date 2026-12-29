import { randomBytes } from 'node:crypto';
import { Op } from 'sequelize';
import { fields, fail, validId, text } from '../authorization/administrativePolicy.js';

const GENERAL = ['razon_social', 'direccion_fiscal', 'cuil_cuit', 'iva_id', 'telefono', 'email',
  'direccion', 'ciudad', 'provincia', 'pais', 'estado', 'modo_ingreso', 'notas', 'categoria',
  'litros_estimados', 'comodato', 'tipo_cliente_id', 'price_list_id'];
const plain = (row) => row.get({ plain: true });

/** Provisión fija Cliente; nunca delega administración genérica de cuentas. */
export class CommercialAccountService {
  constructor({ security, models }) { this.security = security; this.models = models; }

  data(body, creation = false) {
    fields(body, [...GENERAL, 'ingenieros', 'tipoCliente']);
    const result = Object.fromEntries(Object.entries(body).filter(([key]) => GENERAL.includes(key)));
    if ('tipoCliente' in body) {
      if ('tipo_cliente_id' in body && Number(body.tipoCliente) !== Number(body.tipo_cliente_id)) fail('INVALID_FIELDS', 'Tipo de cliente ambiguo', 400);
      result.tipo_cliente_id = body.tipoCliente;
    }
    for (const key of ['razon_social', 'email']) if (creation || key in result) result[key] = text(result[key], key, 255);
    if ('email' in result && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)) fail('INVALID_EMAIL', 'Email inválido', 400);
    if (creation || 'iva_id' in result) result.iva_id = validId(result.iva_id, 'iva_id');
    for (const key of ['tipo_cliente_id', 'price_list_id']) if (key in result) result[key] = result[key] === '' || result[key] === null ? null : validId(result[key], key);
    return result;
  }

  async validateReferences(ctx, data) {
    if (data.price_list_id != null) {
      const list = await this.models.PriceLists.findByPk(data.price_list_id, { transaction: ctx.transaction, lock: ctx.transaction.LOCK.UPDATE });
      if (!list?.activo) fail('INVALID_PRICE_LIST', 'Lista inexistente o desactivada', 400);
    }
    if (data.tipo_cliente_id != null && !await this.models.TipoClientes.findByPk(data.tipo_cliente_id, { transaction: ctx.transaction, lock: ctx.transaction.LOCK.UPDATE })) fail('INVALID_CLIENT_TYPE', 'Tipo inexistente', 400);
  }

  async engineers(ctx, input) {
    if (!Array.isArray(input) || !input.length) fail('INVALID_ENGINEERS', 'Se requiere al menos un ingeniero', 400);
    const result = input.map((item) => {
      fields(item, ['user_id', 'es_principal']);
      if ('es_principal' in item && typeof item.es_principal !== 'boolean') fail('INVALID_ENGINEERS', 'Indicador principal inválido', 400);
      return { user_id: validId(item.user_id), es_principal: !!item.es_principal };
    }).sort((a, b) => a.user_id - b.user_id);
    if (new Set(result.map((row) => row.user_id)).size !== result.length || result.filter((row) => row.es_principal).length !== 1) fail('INVALID_ENGINEERS', 'Asignaciones duplicadas o principal ambiguo', 400);
    const role = ctx.roleByCode('INGENIERO');
    for (const item of result) {
      const user = await this.models.Users.findByPk(item.user_id, { transaction: ctx.transaction, lock: ctx.transaction.LOCK.UPDATE });
      const link = await this.models.UserRoles.findOne({ where: { user_id: item.user_id, role_id: role.id }, transaction: ctx.transaction, lock: ctx.transaction.LOCK.UPDATE });
      if (!user || !link) fail('INVALID_ENGINEERS', 'Ingeniero no vigente', 400);
    }
    return result;
  }

  async provision(ctx, client) {
    const role = ctx.roleByCode('CLIENTE');
    if (!ctx.safeCommonRole(role)) fail('UNSAFE_CLIENT_ROLE', 'El rol Cliente excede el techo de provisión');
    // No hay un contrato de prueba de titularidad para reutilizar cuentas existentes.
    await this.security.uniqueEmail(client.email, ctx.transaction);
    const user = await this.models.Users.create({
      nombre: client.razon_social, email: client.email, telefono: client.telefono || '',
      password: randomBytes(32).toString('base64url'),
    }, ctx.write);
    await this.models.UserRoles.create({ user_id: user.id, role_id: role.id }, ctx.write);
    await client.update({ user_id: user.id }, ctx.write);
    return user.id;
  }

  async create(actorId, body, { notify } = {}) {
    return this.security.mutate(actorId, 'CREATE_COMMERCIAL_ACCOUNT', async (ctx) => {
      ctx.require('clientes.create');
      const data = this.data(body, true);
      ctx.require('clientes.engineers.assign');
      if ('tipo_cliente_id' in data) ctx.require('clientes.type.update');
      if ('price_list_id' in data) ctx.require('clientes.price_list.assign');
      await this.validateReferences(ctx, data);
      const engineers = await this.engineers(ctx, body.ingenieros);
      const alternatives = [{ email: data.email }, ...(data.cuil_cuit ? [{ cuil_cuit: data.cuil_cuit }] : [])];
      if (await this.models.Clientes.findOne({ where: { [Op.or]: alternatives }, paranoid: false, transaction: ctx.transaction, lock: ctx.transaction.LOCK.UPDATE })) fail('CLIENT_EXISTS', 'Identidad comercial ya registrada; requiere revisión', 409);
      const client = await this.models.Clientes.create({ ...data, tipo_registro: 'cliente', user_id: null }, ctx.write);
      const userId = await this.provision(ctx, client);
      await this.models.ClienteIngenieros.bulkCreate(engineers.map((row) => ({ ...row, cliente_id: client.id })), ctx.write);
      await ctx.audit('CREATE_COMMERCIAL_ACCOUNT', 'clientes', client.id, null, { user_id: userId, role: 'CLIENTE', engineer_ids: engineers.map((row) => row.user_id) });
      if (notify) for (const engineer of engineers) ctx.afterCommit.push(() => notify({ cliente: plain(client), ingenieroId: engineer.user_id, usuarioFromId: ctx.actor.id }));
      return { ok: true, mensaje: 'Cliente creado exitosamente', cliente: plain(client) };
    });
  }

  async convert(actorId, id, body = {}, { notify } = {}) {
    id = validId(id, 'cliente_id');
    return this.security.mutate(actorId, 'CONVERT_PROSPECT', async (ctx) => {
      ctx.require('prospectos.convert'); fields(body, []);
      const client = await this.models.Clientes.findOne({ where: { id, tipo_registro: 'prospecto' }, transaction: ctx.transaction, lock: ctx.transaction.LOCK.UPDATE });
      if (!client) fail('PROSPECT_NOT_FOUND', 'Prospecto no disponible', 404);
      this.data({ razon_social: client.razon_social, email: client.email, iva_id: client.iva_id }, true);
      const creatorId = client.user_id; // En prospectos es creador, no titular comercial.
      const userId = await this.provision(ctx, client);
      await client.update({ tipo_registro: 'cliente', estado: 'Activo' }, ctx.write);
      await this.models.ClienteInvitaciones.update({ estado: 'expirado' }, { ...ctx.write, where: { cliente_id: id, estado: 'pendiente', usado_at: null } });
      await ctx.audit('CONVERT_PROSPECT', 'clientes', id, { creator_reference: creatorId, tipo_registro: 'prospecto' }, { user_id: userId, tipo_registro: 'cliente', role: 'CLIENTE' });
      if (notify) ctx.afterCommit.push(() => notify({ cliente: plain(client) }));
      return { ok: true, mensaje: 'Prospecto convertido en cliente', cliente: plain(client) };
    });
  }

  async update(actorId, id, body) {
    id = validId(id, 'cliente_id');
    return this.security.mutate(actorId, 'UPDATE_CLIENT', async (ctx) => {
      const data = this.data(body);
      // La autorización general legacy de edición continúa en su ruta; aquí se
      // cierran exclusivamente las vías de provisión y campos administrativos.
      if ('ingenieros' in body) ctx.require('clientes.engineers.assign');
      if ('tipo_cliente_id' in data) ctx.require('clientes.type.update');
      if ('price_list_id' in data) ctx.require('clientes.price_list.assign');
      await this.validateReferences(ctx, data);
      const engineers = 'ingenieros' in body ? await this.engineers(ctx, body.ingenieros) : null;
      const client = await this.models.Clientes.findByPk(id, { transaction: ctx.transaction, lock: ctx.transaction.LOCK.UPDATE });
      if (!client) fail('CLIENT_NOT_FOUND', 'Cliente no disponible', 404);
      const old = plain(client);
      await client.update(data, ctx.write);
      if (engineers) {
        await this.models.ClienteIngenieros.destroy({ ...ctx.write, where: { cliente_id: id } });
        await this.models.ClienteIngenieros.bulkCreate(engineers.map((row) => ({ ...row, cliente_id: id })), ctx.write);
      }
      await ctx.audit('UPDATE_CLIENT', 'clientes', id, old, { ...plain(client), ...(engineers ? { ingenieros: engineers } : {}) });
      return { ok: true, mensaje: 'Cliente actualizado exitosamente', cliente: plain(client) };
    });
  }

  async delete(actorId, id) {
    id = validId(id, 'cliente_id');
    return this.security.mutate(actorId, 'DELETE_CLIENT', async (ctx) => {
      ctx.require('clientes.delete');
      const client = await this.models.Clientes.findByPk(id, { transaction: ctx.transaction, lock: ctx.transaction.LOCK.UPDATE });
      if (!client) fail('CLIENT_NOT_FOUND', 'Cliente no disponible', 404);
      for (const model of [this.models.Maquinas, this.models.Pozo, this.models.Jornada]) {
        if (await model.count({ where: { cliente_id: id }, transaction: ctx.transaction })) fail('CLIENT_IN_USE', 'El cliente tiene servicios asociados', 409);
      }
      await client.destroy(ctx.write);
      await ctx.audit('DELETE_CLIENT', 'clientes', id, { user_id: client.user_id }, { deleted: true, account_preserved: true });
      return { ok: true, mensaje: 'Cliente eliminado; cuenta e historial conservados' };
    });
  }
}

