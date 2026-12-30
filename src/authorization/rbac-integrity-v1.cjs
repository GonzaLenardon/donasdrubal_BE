'use strict';
// Dependencia versionada de las migraciones 2.3.C; congelar tras su primera ejecución.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const registry = require('./rbac-policy-registry-v1.json');
const tables = ['users','roles','permissions','user_roles','role_permissions','clientes','cliente_ingenieros'];
const columns = [{table:'roles',column:'codigo'},{table:'role_permissions',column:'scope_code'}];
const indexes = [
  {table:'roles',name:'rbac_uq_roles_codigo',fields:['codigo'],unique:true},
  {table:'permissions',name:'rbac_uq_permissions_nombre',fields:['nombre'],unique:true},
  {table:'user_roles',name:'rbac_ix_user_roles_role_user',fields:['role_id','user_id'],unique:false},
  {table:'role_permissions',name:'rbac_ix_role_permissions_permission_role',fields:['permission_id','role_id'],unique:false},
  {table:'cliente_ingenieros',name:'rbac_ix_cliente_ingenieros_user_cliente',fields:['user_id','cliente_id'],unique:false},
  {table:'clientes',name:'rbac_ix_clientes_user_tipo_deleted',fields:['user_id','tipo_registro','deletedAt'],unique:false},
];
const foreignKeys = [
  {table:'user_roles',column:'user_id',parent:'users',name:'rbac_fk_user_roles_user'},
  {table:'user_roles',column:'role_id',parent:'roles',name:'rbac_fk_user_roles_role'},
  {table:'role_permissions',column:'role_id',parent:'roles',name:'rbac_fk_role_permissions_role'},
  {table:'role_permissions',column:'permission_id',parent:'permissions',name:'rbac_fk_role_permissions_permission'},
  {table:'cliente_ingenieros',column:'cliente_id',parent:'clientes',name:'rbac_fk_cliente_ingenieros_cliente'},
  {table:'cliente_ingenieros',column:'user_id',parent:'users',name:'rbac_fk_cliente_ingenieros_user'},
  {table:'clientes',column:'user_id',parent:'users',name:'rbac_fk_clientes_user'},
];
const digest = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const approvalToken = digest({version:1,columns,indexes,foreignKeys});
const quote = (name) => '`' + name.replaceAll('`','``') + '`';
const fail = (code) => {const e = new Error(code);e.code=code;throw e;};
async function rows(qi,sql,replacements={}) {return (await qi.sequelize.query(sql,{replacements}))[0];}
async function identity(qi) {return (await rows(qi,'SELECT @@server_uuid AS uuid, VERSION() AS version, DATABASE() AS database_name'))[0];}
async function gate(qi) {
  if (process.env.RBAC_INTEGRITY_APPROVAL!==approvalToken || process.env.RBAC_INTEGRITY_MAINTENANCE!=='CONFIRMED_WRITERS_STOPPED') fail('INTEGRITY_APPROVAL_REQUIRED');
  const target = JSON.parse(process.env.RBAC_INTEGRITY_TARGET || '{}');
  assert.deepEqual(await identity(qi),target,'INTEGRITY_TARGET_MISMATCH');
  const [checks] = await rows(qi,'SELECT @@foreign_key_checks AS enabled');
  if (checks.enabled!==1) fail('FOREIGN_KEY_CHECKS_REQUIRED');
}
async function physical(qi) {
  const engine = await rows(qi,'SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (:tables) ORDER BY TABLE_NAME',{tables});
  if(engine.length!==tables.length || engine.some(row=>row.engine!=='InnoDB')) fail('INTEGRITY_TABLE_ENGINE');
  const cols = await rows(qi,'SELECT TABLE_NAME AS t,COLUMN_NAME AS c,COLUMN_TYPE AS type,IS_NULLABLE AS nullable,COLUMN_DEFAULT AS def,CHARACTER_SET_NAME AS charset,COLLATION_NAME AS collation,EXTRA AS extra FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (:tables) ORDER BY TABLE_NAME,ORDINAL_POSITION',{tables});
  const ix = await rows(qi,'SELECT TABLE_NAME AS t,INDEX_NAME AS name,NON_UNIQUE AS nonUnique,SEQ_IN_INDEX AS seq,COLUMN_NAME AS c,SUB_PART AS prefix,INDEX_TYPE AS type,IS_VISIBLE AS visible,COLLATION AS direction FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (:tables) ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX',{tables});
  const fk = await rows(qi,'SELECT k.TABLE_NAME AS t,k.CONSTRAINT_NAME AS name,k.COLUMN_NAME AS c,k.REFERENCED_TABLE_NAME AS parent,k.REFERENCED_COLUMN_NAME AS parentColumn,k.ORDINAL_POSITION AS seq,r.DELETE_RULE AS deleteRule,r.UPDATE_RULE AS updateRule FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME WHERE k.CONSTRAINT_SCHEMA=DATABASE() ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION');
  return {cols,ix,fk};
}
function column(state,t,c) {const found=state.cols.find(row=>row.t===t&&row.c===c);if(!found)fail('COLUMN_MISSING');return found;}
function exactIndex(rows,definition) {
  return rows.length>=definition.fields.length && (!definition.unique || rows.length===definition.fields.length) &&
    rows.slice(0,definition.fields.length).every((row,i)=>row.c===definition.fields[i]&&row.prefix==null&&row.type==='BTREE'&&row.visible==='YES'&&(row.direction==='A'||(definition.unique&&row.direction==='D'))) &&
    (!definition.unique || rows.every(row=>row.nonUnique===0));
}
function matchingIndex(state,definition) {
  const named=state.ix.filter(row=>row.t===definition.table&&row.name===definition.name);
  if(named.length && (!exactIndex(named,definition) || named.length!==definition.fields.length || named[0].nonUnique!==(definition.unique?0:1))) fail('INCOMPATIBLE_OWN_INDEX');
  if(named.length) return definition.name;
  const names=[...new Set(state.ix.filter(row=>row.t===definition.table).map(row=>row.name))];
  return names.find(name=>exactIndex(state.ix.filter(row=>row.t===definition.table&&row.name===name),definition)) || null;
}
function matchingForeignKey(state,definition) {
  const named=state.fk.filter(row=>row.name===definition.name);
  const match=(list)=>list.length===1&&list[0].t===definition.table&&list[0].c===definition.column&&list[0].parent===definition.parent&&list[0].parentColumn==='id'&&list[0].deleteRule==='RESTRICT'&&list[0].updateRule==='RESTRICT';
  if(named.length&&!match(named))fail('INCOMPATIBLE_OWN_FOREIGN_KEY');
  const onColumn=state.fk.filter(row=>row.t===definition.table&&row.c===definition.column);
  if(onColumn.length && (onColumn.length!==1 || !match(state.fk.filter(row=>row.t===definition.table&&row.name===onColumn[0].name))))fail('INCOMPATIBLE_FOREIGN_KEY');
  return named.length?definition.name:(onColumn.length?onColumn[0].name:null);
}
function validateSchema(state) {
  for(const item of columns) {
    const c=column(state,item.table,item.column);
    if(c.type!=='varchar(64)'||c.charset!=='ascii'||c.collation!=='ascii_bin'||c.def!==null||c.extra!=='')fail('INCOMPATIBLE_RBAC_COLUMN');
  }
  const p=column(state,'permissions','nombre');
  if(p.type!=='varchar(100)'||p.nullable!=='NO'||p.def!==null||!p.charset||!p.collation||p.extra!=='')fail('INCOMPATIBLE_PERMISSION_COLUMN');
  for(const f of foreignKeys) {
    const child=column(state,f.table,f.column),parent=column(state,f.parent,'id');
    if(child.type!=='int'||parent.type!=='int'||child.type!==parent.type)fail('INCOMPATIBLE_FOREIGN_KEY_TYPES');
    if(child.nullable!==(f.table==='clientes'?'YES':'NO')||parent.nullable!=='NO')fail('INCOMPATIBLE_PARENT_NULLABILITY');
    matchingForeignKey(state,f);
  }
  for(const [t,fields] of [['user_roles',['user_id','role_id']],['role_permissions',['role_id','permission_id']]]) {
    const pk=state.ix.filter(row=>row.t===t&&row.name==='PRIMARY');
    if(!exactIndex(pk,{fields,unique:true})||pk.length!==2)fail('COMPOUND_PRIMARY_KEY_CHANGED');
  }
  if(state.ix.some(row=>row.t==='cliente_ingenieros'&&row.name==='PRIMARY') ||
    !matchingIndex(state,{table:'cliente_ingenieros',name:'__check_existing_ci_unique',fields:['cliente_id','user_id'],unique:true}))fail('CLIENT_ENGINEER_STRUCTURE_CHANGED');
  for(const index of indexes)matchingIndex(state,index);
}
async function validateData(qi) {
  for(const f of foreignKeys) {
    const [bad]=await rows(qi,'SELECT COUNT(*) AS n FROM '+quote(f.table)+' c LEFT JOIN '+quote(f.parent)+' p ON p.id=c.'+quote(f.column)+' WHERE c.'+quote(f.column)+' IS NOT NULL AND p.id IS NULL');
    if(Number(bad.n))fail('PHYSICAL_ORPHANS');
  }
  for(const [t,fields] of [['roles',['codigo']],['permissions',['nombre']],['user_roles',['user_id','role_id']],['role_permissions',['role_id','permission_id']],['cliente_ingenieros',['cliente_id','user_id']]]) {
    const grouped=fields.map(quote).join(',');
    if((await rows(qi,'SELECT '+grouped+' FROM '+quote(t)+' GROUP BY '+grouped+' HAVING COUNT(*)>1 LIMIT 1')).length)fail('DUPLICATE_IDENTIFIERS_OR_PAIRS');
  }
  for(const [t,keys] of [['roles',['codigo']],['permissions',['nombre']],['user_roles',['user_id','role_id']],['role_permissions',['role_id','permission_id','scope_code']],['cliente_ingenieros',['cliente_id','user_id']]]) {
    const [bad]=await rows(qi,'SELECT COUNT(*) AS n FROM '+quote(t)+' WHERE '+keys.map(c=>quote(c)+' IS NULL').join(' OR '));
    if(Number(bad.n))fail('NULL_IN_REQUIRED_COLUMN');
  }
  for(const role of await rows(qi,'SELECT codigo FROM roles'))if(!/^[A-Z][A-Z0-9_]{0,63}$/.test(role.codigo))fail('INVALID_ROLE_CODE');
  const permissions=await rows(qi,'SELECT id,nombre FROM permissions');
  for(const p of permissions)if(!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(p.nombre)||p.nombre.length>100)fail('INVALID_PERMISSION_IDENTIFIER');
  const names=new Map(permissions.map(p=>[p.id,p.nombre]));
  for(const g of await rows(qi,'SELECT permission_id,scope_code FROM role_permissions'))if(!registry.policies[g.scope_code]?.defined||!registry.compatibility[names.get(g.permission_id)]?.includes(g.scope_code))fail('INCOMPATIBLE_SCOPE');
}
async function preflight(qi) {const state=await physical(qi);validateSchema(state);await validateData(qi);return state;}
async function content(qi) {
  const result={};
  for(const t of tables)result[t]=digest((await rows(qi,'SELECT * FROM '+quote(t))).map(row=>JSON.stringify(row)).sort());
  return result;
}
async function alter(qi,sql) {
  await qi.sequelize.query('SET SESSION lock_wait_timeout=15');
  await qi.sequelize.query(sql);
}
async function foundationsUp(qi) {
  await gate(qi);let state=await preflight(qi);const before=await content(qi);
  for(const item of columns) {
    if(column(state,item.table,item.column).nullable==='YES')await alter(qi,'ALTER TABLE '+quote(item.table)+' MODIFY COLUMN '+quote(item.column)+' VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL');
    state=await physical(qi);if(column(state,item.table,item.column).nullable!=='NO')fail('COLUMN_POSTCONDITION');
  }
  for(const index of indexes) {
    if(!matchingIndex(state,index))await alter(qi,'ALTER TABLE '+quote(index.table)+' ADD '+(index.unique?'UNIQUE ':'')+'INDEX '+quote(index.name)+' ('+index.fields.map(quote).join(',')+')');
    state=await physical(qi);if(!matchingIndex(state,index))fail('INDEX_POSTCONDITION');
  }
  assert.deepEqual(await content(qi),before,'DATA_CHANGED_DURING_DDL');await preflight(qi);
}
async function foreignKeysUp(qi) {
  await gate(qi);let state=await preflight(qi);const before=await content(qi);
  if(columns.some(c=>column(state,c.table,c.column).nullable!=='NO')||indexes.some(i=>!matchingIndex(state,i)))fail('FOUNDATIONS_REQUIRED');
  for(const f of foreignKeys) {
    if(!matchingForeignKey(state,f))await alter(qi,'ALTER TABLE '+quote(f.table)+' ADD CONSTRAINT '+quote(f.name)+' FOREIGN KEY ('+quote(f.column)+') REFERENCES '+quote(f.parent)+' (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT');
    state=await physical(qi);if(!matchingForeignKey(state,f))fail('FOREIGN_KEY_POSTCONDITION');
  }
  assert.deepEqual(await content(qi),before,'DATA_CHANGED_DURING_DDL');await preflight(qi);
}
async function foreignKeysDown(qi) {
  await gate(qi);let state=await physical(qi);validateSchema(state);const before=await content(qi);
  for(const f of [...foreignKeys].reverse()) {
    const found=matchingForeignKey(state,f);
    if(found===f.name)await alter(qi,'ALTER TABLE '+quote(f.table)+' DROP FOREIGN KEY '+quote(f.name));
    state=await physical(qi);
  }
  assert.deepEqual(await content(qi),before,'DATA_CHANGED_DURING_DDL');
}
async function foundationsDown(qi) {
  await gate(qi);let state=await physical(qi);validateSchema(state);const before=await content(qi);
  // No eliminar índices usados por FK (propias o ajenas): bajar primero su migración.
  if(state.fk.some(f=>foreignKeys.some(own=>own.name===f.name)))fail('FOREIGN_KEY_DEPENDENCY');
  const preserved=state.ix.filter(row=>!indexes.some(own=>own.table===row.t&&own.name===row.name));
  const groups=new Map();for(const f of state.fk){const key=f.t+':'+f.name;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(f);}
  for(const group of groups.values())for(const side of ['child','parent']){
    const table=side==='child'?group[0].t:group[0].parent;
    const fields=group.map(f=>side==='child'?f.c:f.parentColumn);
    const removed=indexes.some(i=>i.table===table&&fields.every((c,n)=>i.fields[n]===c)&&state.ix.some(row=>row.t===table&&row.name===i.name));
    if(removed&&!matchingIndex({...state,ix:preserved},{table,name:'__dependency_check',fields,unique:false}))fail('FOREIGN_KEY_DEPENDENCY');
  }
  for(const index of [...indexes].reverse()) {
    if(state.ix.some(row=>row.t===index.table&&row.name===index.name))await alter(qi,'ALTER TABLE '+quote(index.table)+' DROP INDEX '+quote(index.name));
    state=await physical(qi);
  }
  for(const item of [...columns].reverse())if(column(state,item.table,item.column).nullable==='NO')await alter(qi,'ALTER TABLE '+quote(item.table)+' MODIFY COLUMN '+quote(item.column)+' VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL');
  assert.deepEqual(await content(qi),before,'DATA_CHANGED_DURING_DDL');validateSchema(await physical(qi));
}
async function finalState(qi) {
  const state=await preflight(qi);
  if(columns.some(c=>column(state,c.table,c.column).nullable!=='NO')||indexes.some(i=>!matchingIndex(state,i))||foreignKeys.some(f=>!matchingForeignKey(state,f)))fail('INCOMPLETE_INTEGRITY');
  return {state,indexes:indexes.map(i=>({table:i.table,name:matchingIndex(state,i)})),foreignKeys:foreignKeys.map(f=>({table:f.table,name:matchingForeignKey(state,f)}))};
}
module.exports={tables,columns,indexes,foreignKeys,approvalToken,digest,rows,identity,physical,validateSchema,validateData,preflight,content,foundationsUp,foreignKeysUp,foreignKeysDown,foundationsDown,finalState};
