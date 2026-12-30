import { DataTypes, Model } from 'sequelize';
import db from '../config/database.js';

class RolePermissions extends Model {}

RolePermissions.init(
  {
    role_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      primaryKey: true,
    },
    permission_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      primaryKey: true,
    },
    scope_code: {
      type: DataTypes.STRING(64),
      allowNull: false,
    },
  },
  {
    sequelize: db,
    modelName: 'RolePermissions',
    tableName: 'role_permissions',
    timestamps: false,
    indexes: [{ name: 'rbac_ix_role_permissions_permission_role', fields: ['permission_id', 'role_id'] }],
  },
);

export default RolePermissions;
