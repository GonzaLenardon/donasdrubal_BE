import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { Op } from 'sequelize';
import {
  Calibraciones,
  Clientes,
  Jornada,
  Maquinas,
  MuestraAgua,
  Pozo,
  TipoClientes,
  Users,
} from '../../models/index.js';
import InformeCrmService, { FiltroInvalidoError } from './informeCrmService.js';

const modelos = [
  Calibraciones,
  Clientes,
  Jornada,
  Maquinas,
  MuestraAgua,
  Pozo,
  TipoClientes,
  Users,
];
const findAllOriginales = new Map(modelos.map((modelo) => [modelo, modelo.findAll]));

after(() => {
  for (const [modelo, findAll] of findAllOriginales) {
    modelo.findAll = findAll;
  }
});

test('filtra actividades por estado y devuelve el estado en el detalle', async () => {
  const actividades = [
    { id: 1, cliente_id: 77, responsable_id: 9, estado: 'PENDIENTE', createdAt: '2026-01-10', updatedAt: '2026-01-10' },
    { id: 2, cliente_id: 77, responsable_id: 9, estado: 'EN PROCESO', createdAt: '2026-01-11', updatedAt: '2026-01-11' },
    { id: 3, cliente_id: 77, responsable_id: 9, estado: 'CERRADO', createdAt: '2026-01-12', updatedAt: '2026-01-12' },
  ];

  TipoClientes.findAll = async () => [{ id: 1, tipoClientes: 'a' }];
  Clientes.findAll = async () => [
    { id: 77, razon_social: 'Cliente de prueba', tipo_cliente_id: 1 },
  ];
  Maquinas.findAll = async () => [];
  Pozo.findAll = async () => [];
  Jornada.findAll = async ({ where }) =>
    actividades.filter((actividad) =>
      where.estado[Op.in].includes(actividad.estado),
    );
  MuestraAgua.findAll = async () => [];
  Calibraciones.findAll = async () => [];
  Users.findAll = async () => [{ id: 9, nombre: 'Ingeniera de prueba' }];

  const informe = await new InformeCrmService().generar({
    fechaInicio: '2026-01-01',
    fechaFin: '2026-01-31',
    servicios: ['jornada'],
    estados: ['cerrado', 'pendiente'],
  });

  assert.deepEqual(
    informe.detalle.map(({ estado }) => estado),
    ['PENDIENTE', 'CERRADO'],
  );
  assert.deepEqual(informe.filtros.estados, ['CERRADO', 'PENDIENTE']);
  assert.equal(informe.detalle[0].tipoCliente, 'a');

  await assert.rejects(
    new InformeCrmService().generar({
      fechaInicio: '2026-01-01',
      fechaFin: '2026-01-31',
      estados: ['cancelado'],
    }),
    FiltroInvalidoError,
  );
});
