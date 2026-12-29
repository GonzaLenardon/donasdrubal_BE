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
      allowNull: true,
    },
  },
  {
    sequelize: db,
    modelName: 'RolePermissions',
    tableName: 'role_permissions',
    timestamps: false,
  },
);

export default RolePermissions;
