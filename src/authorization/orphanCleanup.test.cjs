'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const cleanup = require('./orphanCleanup.cjs');
const copy = (value) => JSON.parse(JSON.stringify(value));
function fixture() {
  const tables = {
    roles:[{id:1,codigo:'ADMINISTRADOR',deletedAt:null},{id:2,codigo:'INGENIERO',deletedAt:null},{id:3,codigo:'CLIENTE',deletedAt:null},{id:4,codigo:'SUPERADMIN',deletedAt:null}],
    users:[1,8,9,10,119].map((id) => ({id,deletedAt:null})),
    permissions:[],role_permissions:[],
    clientes:[{id:1,user_id:1,tipo_registro:'cliente',deletedAt:null}],
    user_roles:[{user_id:1,role_id:1},{user_id:8,role_id:1},...[9,10,119].map((user_id)=>({user_id,role_id:2})),...cleanup.plan.entries.filter((e)=>e.table==='user_roles').map((e)=>copy(e.row))],
    cliente_ingenieros:[{cliente_id:1,user_id:8,es_principal:1},...[...cleanup.plan.entries,...cleanup.plan.preservedOrphans].filter((e)=>e.table==='cliente_ingenieros').map((e)=>copy(e.row))],
  };
  const qi={sequelize:{query:async(sql)=>{const name=sql.match(/ FROM (\w+)/)[1];assert.ok(tables[name]);return [copy(tables[name]),{}];}}};
  return {tables,qi};
}
test('plan reducido explícito: seis candidatos y (54,8) protegido por decisión del usuario',async()=>{
  const f=fixture(),state=await cleanup.inspect(f.qi);
  assert.equal(cleanup.validate(state).length,6);
  assert.equal(state.report.orphanCI.length,6);
  assert.ok(!cleanup.plan.entries.some((e)=>e.table==='cliente_ingenieros'&&e.key.cliente_id===54&&e.key.user_id===8));
  assert.equal(cleanup.plan.preservedOrphans.length,1);
});
test('diagnóstico distingue padre físico ausente de usuario y cliente soft-deleted',async()=>{
  const f=fixture();
  f.tables.users.push({id:67,deletedAt:'2026-01-01'});
  f.tables.clientes.push({id:100,user_id:1,tipo_registro:'cliente',deletedAt:'2026-01-01'});
  const state=await cleanup.inspect(f.qi);
  assert.equal(state.report.orphanUR.length,0);
  assert.equal(state.report.orphanCI.length,4);
  assert.equal(state.report.softUR.length,1);
  assert.equal(state.report.softCI.length,2);
  assert.throws(()=>cleanup.validate(state),{code:'CANDIDATE_PARENT_RECOVERED'});
});
test('diagnóstico detecta duplicados sin necesitar retirar las PK/UNIQUE de MySQL',async()=>{
  const f=fixture();
  f.tables.user_roles.push(copy(f.tables.user_roles[0]));
  f.tables.cliente_ingenieros.push(copy(f.tables.cliente_ingenieros[0]));
  f.tables.role_permissions.push({role_id:1,permission_id:1,scope_code:'GLOBAL'},{role_id:1,permission_id:1,scope_code:'GLOBAL'});
  f.tables.permissions.push({id:1,nombre:'clientes.view'});
  const state=await cleanup.inspect(f.qi);
  assert.equal(state.report.duplicateUR.length,1);
  assert.equal(state.report.duplicateCI.length,1);
  assert.equal(state.report.duplicateRP.length,1);
  assert.throws(()=>cleanup.validate(state),{code:'UNEXPECTED_duplicateUR'});
});
test('nulos de puentes y propietarios inexistentes bloquean el plan, sin reparación inferida',async()=>{
  const f=fixture();
  f.tables.user_roles.push({user_id:null,role_id:3});
  f.tables.cliente_ingenieros.push({cliente_id:1,user_id:8,es_principal:null});
  f.tables.role_permissions.push({role_id:1,permission_id:1,scope_code:null});
  f.tables.permissions.push({id:1,nombre:'clientes.view'});
  f.tables.clientes.push({id:2,user_id:999,tipo_registro:'cliente',deletedAt:null});
  const state=await cleanup.inspect(f.qi);
  assert.equal(state.report.nullUR.length,1);
  assert.equal(state.report.nullCI.length,1);
  assert.equal(state.report.nullRP.length,1);
  assert.equal(state.report.missingOwners.length,1);
  assert.throws(()=>cleanup.validate(state),{code:'UNEXPECTED_nullUR'});
});
test('huérfanos con nuevas claves o un padre faltante diferente no amplían la lista',async()=>{
  const f=fixture();
  f.tables.users=f.tables.users.filter((u)=>u.id!==8);
  const state=await cleanup.inspect(f.qi);
  assert.throws(()=>cleanup.validate(state),{code:'UNAPPROVED_ORPHAN'});
});
test('integridad de respaldo vincula valores completos y versión exacta del plan',()=>{
  const packet={version:1,planDigest:cleanup.digest(cleanup.plan),records:cleanup.plan.entries.map((e)=>({table:e.table,row:copy(e.row)}))};
  cleanup.validatePacket(packet,cleanup.digest(packet));
  assert.throws(()=>cleanup.validatePacket({...packet,version:2},cleanup.digest(packet)),{code:'BACKUP_INTEGRITY_FAILED'});
  const changed=copy(packet);changed.records[0].row.user_id=999;
  assert.throws(()=>cleanup.validatePacket(changed,cleanup.digest(changed)),{code:'INVALID_BACKUP_RECORD'});
});
test('migración falla antes de leer archivos o consultar sin aprobación y mantenimiento',async()=>{
  const {up,down}=require('../migrations/'+cleanup.migrationName);
  const previous=process.env.RBAC_ORPHAN_CLEANUP_APPROVAL;
  delete process.env.RBAC_ORPHAN_CLEANUP_APPROVAL;
  try{await assert.rejects(up({}),{code:'EXPLICIT_APPROVAL_AND_MAINTENANCE_REQUIRED'});}finally{if(previous)process.env.RBAC_ORPHAN_CLEANUP_APPROVAL=previous;}
  await assert.rejects(down(),/MANUAL_RECOVERY_REQUIRED/);
});

