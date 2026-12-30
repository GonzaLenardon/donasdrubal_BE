'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),v=require('./rbac-integrity-v1.cjs');
function fixture(){
  const cols=[];
  function add(t,c,type='int',nullable='NO',charset=null,collation=null){if(!cols.some(x=>x.t===t&&x.c===c))cols.push({t,c,type,nullable,charset,collation,def:null,extra:''});}
  for(const f of v.foreignKeys){add(f.parent,'id');add(f.table,f.column,'int',f.table==='clientes'?'YES':'NO');}
  add('roles','codigo','varchar(64)','YES','ascii','ascii_bin');add('role_permissions','scope_code','varchar(64)','YES','ascii','ascii_bin');add('permissions','nombre','varchar(100)','NO','utf8mb3','utf8mb3_general_ci');
  const ix=[];function index(t,name,fields){fields.forEach((c,i)=>ix.push({t,name,c,seq:i+1,nonUnique:0,prefix:null,type:'BTREE',visible:'YES',direction:'A'}));}
  index('user_roles','PRIMARY',['user_id','role_id']);index('role_permissions','PRIMARY',['role_id','permission_id']);index('cliente_ingenieros','legacy_unique',['cliente_id','user_id']);
  return {cols,ix,fk:[]};
}
test('gates de DDL impiden consultar sin aprobación expresa',async()=>{
  const saved=process.env.RBAC_INTEGRITY_APPROVAL;delete process.env.RBAC_INTEGRITY_APPROVAL;
  try{for(const name of ['foundationsUp','foundationsDown','foreignKeysUp','foreignKeysDown'])await assert.rejects(v[name]({}),{code:'INTEGRITY_APPROVAL_REQUIRED'});}
  finally{if(saved!==undefined)process.env.RBAC_INTEGRITY_APPROVAL=saved;}
});
test('contrato físico base y collation de permisos conservada admiten variantes compatibles',()=>{
  const state=fixture();v.validateSchema(state);
  const p=state.cols.find(c=>c.t==='permissions'&&c.c==='nombre');p.charset='utf8mb4';p.collation='utf8mb4_unicode_ci';v.validateSchema(state);
});
test('columnas ASCII no admiten defaults, longitud ni collation divergentes',()=>{
  for(const change of [{type:'varchar(32)'},{charset:'utf8mb3'},{collation:'ascii_general_ci'},{def:'GLOBAL'},{extra:'VIRTUAL GENERATED'}]){
    const state=fixture();Object.assign(state.cols.find(c=>c.t==='roles'&&c.c==='codigo'),change);assert.throws(()=>v.validateSchema(state),{code:'INCOMPATIBLE_RBAC_COLUMN'});
  }
});
test('tipos signed y nulabilidad del propietario se verifican antes de DDL',()=>{
  const state=fixture();state.cols.find(c=>c.t==='clientes'&&c.c==='user_id').type='int unsigned';assert.throws(()=>v.validateSchema(state),{code:'INCOMPATIBLE_FOREIGN_KEY_TYPES'});
  const nullable=fixture();nullable.cols.find(c=>c.t==='clientes'&&c.c==='user_id').nullable='NO';assert.throws(()=>v.validateSchema(nullable),{code:'INCOMPATIBLE_PARENT_NULLABILITY'});
});
test('índice de nombre reservado con prefijo o columnas distintas es incompatible',()=>{
  for(const change of [{c:'nombre'},{prefix:10},{nonUnique:1}]){
    const state=fixture();state.ix.push({t:'roles',name:'rbac_uq_roles_codigo',c:'codigo',seq:1,nonUnique:0,prefix:null,type:'BTREE',visible:'YES',direction:'A',...change});
    assert.throws(()=>v.validateSchema(state),{code:'INCOMPATIBLE_OWN_INDEX'});
  }
});
test('FK incompatibles no se reemplazan ni se convierten silenciosamente',()=>{
  for(const change of [{deleteRule:'CASCADE'},{updateRule:'SET NULL'},{parent:'clientes'},{parentColumn:'otro'}]){
    const state=fixture();state.fk.push({t:'user_roles',name:'rbac_fk_user_roles_user',c:'user_id',parent:'users',parentColumn:'id',seq:1,deleteRule:'RESTRICT',updateRule:'RESTRICT',...change});
    assert.throws(()=>v.validateSchema(state),{code:'INCOMPATIBLE_OWN_FOREIGN_KEY'});
  }
});
test('PK compuestas y UNIQUE de ClienteIngenieros se conservan sin inventar una PK',()=>{
  const state=fixture();state.ix=state.ix.filter(i=>!(i.t==='user_roles'&&i.c==='role_id'));assert.throws(()=>v.validateSchema(state),{code:'COMPOUND_PRIMARY_KEY_CHANGED'});
  const ci=fixture();ci.ix.push({t:'cliente_ingenieros',name:'PRIMARY',c:'cliente_id'});assert.throws(()=>v.validateSchema(ci),{code:'CLIENT_ENGINEER_STRUCTURE_CHANGED'});
});
