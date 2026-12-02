import { Model, DataTypes } from 'sequelize';
import db from '../config/database.js';

class FacturaItems extends Model {}

FacturaItems.init(
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    factura_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    // Detalle del ítem del remito facturado. NULL = fila legado de
    // facturación por remito (sin desglose por producto); la
    // facturación nueva siempre viene por ítem.
    remito_item_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    remito_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    // Origen desde prefactura (si se facturó vía reserva). NULL si
    // fue facturación directa.
    prefactura_item_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    // Cantidad en UNIDAD BASE (litros/kg).
    cantidad_base: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: false,
    },

    // Snapshots de precio (nullable: la fila legado no tiene precios).
    price_list_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    precio_neto_unitario: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: true,
    },

    // Snapshot del descuento particular del cliente aplicado (si lo
    // hubo): precio de lista ANTES del descuento, tipo y valor.
    // NULL en líneas sin descuento, legado o anteriores a esta
    // funcionalidad.
    precio_lista_unitario: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: true,
    },

    descuento_tipo: {
      type: DataTypes.STRING(20),
      allowNull: true,
    },

    descuento_valor: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: true,
    },

    porcentaje_iva: {
      type: DataTypes.DECIMAL(5, 2),
      allowNull: true,
    },

    neto: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: true,
    },

    iva: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: true,
    },

    total: {
      type: DataTypes.DECIMAL(15, 4),
      allowNull: true,
    },

    moneda: {
      type: DataTypes.CHAR(3),
      allowNull: true,
    },
  },
  {
    sequelize: db,
    modelName: 'FacturaItems',
    tableName: 'factura_items',
    timestamps: true,
    indexes: [
      {
        // En MySQL los NULL no colisionan en índices únicos: las filas
        // legado (remito_item_id NULL) no chocan entre sí.
        unique: true,
        fields: ['factura_id', 'remito_item_id'],
        name: 'factura_items_unico',
      },
      {
        fields: ['remito_id'],
        name: 'factura_items_remito',
      },
      {
        fields: ['remito_item_id'],
        name: 'factura_items_remito_item',
      },
    ],
  },
);

export default FacturaItems;
