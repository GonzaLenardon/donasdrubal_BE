import test from 'node:test';
import assert from 'node:assert/strict';
import { Op } from 'sequelize';
import { createRequire } from 'node:module';
import { resolveAuthorizationState, permissionRequirements, functionalDecision } from '../services/AuthorizationService.js';
import { DataScopingService, commercialFilters, clientUpdateRequirements, commercialReadFields } from '../services/DataScopingService.js';
import { scopeRuntimeState, virtualScopeFor } from './scopeRuntime.js';
import { administrativeTransaction, hasAdministrativeLock } from './administrativeTransaction.js';
import { createRbacMiddleware } from '../middlewares/rbac.js';
const require=createRequire(import.meta.url),catalogue=require('./rbac-catalog-v1.json');
const pid=code=>catalogue.permissions.findIndex(p=>p.code===code)+1;
const reqs=(code='clientes.view',mode)=>permissionRequirements(code,mode?{mode}:undefined);
function context(scope='LINKED_CLIENTS',{own=false,sa=false}={}){
  const roles=[{id:10,codigo:'CUSTOM_TEST',nombre:'Libre',deletedAt:null},...(own?[{id:11,codigo:'CLIENTE',nombre:'Cliente',deletedAt:null}]:[]),...(sa?[{id:12,codigo:'SUPERADMIN',nombre:'Otra etiqueta',deletedAt:null}]:[])];
  return resolveAuthorizationState({users:[{id:71,nombre:'Synthetic',email:'synthetic@example.invalid',deletedAt:null}],roles,links:roles.map(r=>({user_id:71,role_id:r.id})),permissions:catalogue.permissions.map((p,i)=>({id:i+1,nombre:p.code})),grants:[{role_id:10,permission_id:pid('clientes.view'),scope_code:scope}]},71);
}
const check=(promise,code)=>assert.rejects(promise,e=>e.code===code);

test('registro runtime reutiliza compatibilidad V1 sin extenderla por tener un evaluador',()=>{
  assert.equal(scopeRuntimeState('clientes.view','LINKED_CLIENTS','clientes').operationallyAvailable,true);
  assert.equal(scopeRuntimeState('clientes.view','OWN_CLIENT','clientes').operationallyAvailable,true);
  assert.equal(scopeRuntimeState('clientes.update','OWN_CLIENT','clientes').operationallyAvailable,false);
  for(const [p,s,d]of [['clientes.view','NOT_APPLICABLE','clientes'],['remitos.view','LINKED_OR_OWN_INTERNAL_REMITOS','remitos'],['clientes.view','GLOBAL',undefined],['prospectos.view','OWN_CLIENT','prospectos'],['compras.cancel','GLOBAL','clientes']])assert.equal(scopeRuntimeState(p,s,d).operationallyAvailable,false);
});
test('excepción virtual SA no cambia contratos intrínsecos OWN_USER ni activa futuros',()=>{
  assert.equal(virtualScopeFor('usuarios.self.view'),'OWN_USER');assert.equal(virtualScopeFor('clientes.view'),'GLOBAL');
  assert.equal(scopeRuntimeState('usuarios.self.view','GLOBAL','clientes','SUPERADMIN').operationallyAvailable,false);
  assert.equal(context('GLOBAL',{sa:true}).has('usuarios.self.view'),false);
});
test('existencia de evaluador no abre authorize funcional ni acredita registro',()=>{
  const c=context();assert.equal(functionalDecision(c,reqs()).reason,'DATA_SCOPING_REQUIRED');assert.equal(functionalDecision(c,reqs()).recordAuthorized,false);
});
test('filtros del solicitante son limitados; no aceptan SQL, scopes, cuenta, includes o paranoid',()=>{
  for(const body of [{where:{}},{user_id:71},{cliente_id:99},{paranoid:false},{scope_code:'GLOBAL'},{include:[]},{attributes:['user_id']},{categoria:'alto'},{estado:'Nuevo'}])assert.throws(()=>commercialFilters(body),{status:400});
  for(const body of [{limit:0},{limit:101},{offset:-1},{limit:'1 OR 1=1'}])assert.throws(()=>commercialFilters(body),{status:400});
  const query=commercialFilters({id:999,search:"' OR 1=1 --",limit:'2',offset:'1'});assert.equal(query.limit,2);assert.equal(query.offset,1);assert.ok(query.where[Op.and].length===2);
});
test('proyección de lectura no publica cuenta, asignaciones, notas ni configuración interna',()=>{
  for(const field of ['user_id','ingenieros','notas','price_list_id','tipo_cliente_id','categoria'])assert.equal(commercialReadFields.includes(field),false);
  assert.ok(commercialReadFields.includes('razon_social'));
});
test('payload general y varios grupos sensibles producen AND con permiso base',()=>{
  assert.deepEqual(clientUpdateRequirements({razon_social:'Actualizado'}).requirements.permissions,['clientes.update']);
  const prepared=clientUpdateRequirements({ingenieros:[],tipoCliente:2,price_list_id:3});
  assert.equal(prepared.requirements.mode,'AND');assert.deepEqual(prepared.requirements.permissions,['clientes.update','clientes.engineers.assign','clientes.type.update','clientes.price_list.assign']);assert.equal(prepared.data.tipo_cliente_id,2);
});
test('identidad y lifecycle no se modifican genéricamente, incluso para SA',()=>{
  for(const body of [{user_id:71},{id:2},{deletedAt:null},{tipo_registro:'cliente'},{createdAt:new Date()},{}])assert.throws(()=>clientUpdateRequirements(body),{status:400});
});
test('listado une scope y filtro con AND, mantiene parámetros de sujeto y nunca devuelve where al caller',async()=>{
  let options;const svc=new DataScopingService({models:{Clientes:{findAndCountAll:async opts=>{options=opts;return {rows:[],count:0};}}},sequelize:{transaction:async(_,fn)=>fn({})}});
  const result=await svc.list(context(),reqs(),{domain:'clientes',filters:{id:999}});
  assert.equal(options.replacements.scope_user,71);assert.ok(options.where[Op.and].length===2);assert.ok(options.where[Op.and][0][Op.and].some(x=>x.tipo_registro==='cliente'&&x.deletedAt===null));assert.deepEqual(result.rows,[]);assert.equal(result.count,0);assert.equal(result.authorization.recordAuthorized,false);assert.equal('where'in result,false);
});
test('dominio, recurso o contrato faltante conservan DATA_SCOPING_REQUIRED',async()=>{
  const svc=new DataScopingService({models:{}});
  await check(svc.get(context(),reqs(),{domain:'clientes'}),'DATA_SCOPING_REQUIRED');
  await check(svc.checkRecord(context(),reqs(),{id:1}),'DATA_SCOPING_REQUIRED');
  await check(svc.list(context(),reqs('clientes.update'),{domain:'clientes'}),'DATA_SCOPING_REQUIRED');
});
test('OWN_CLIENT exige identidad Cliente inequívoca; propietario no Cliente no se concilia automáticamente',async()=>{
  const svc=new DataScopingService({models:{}});
  await check(svc.checkRecord(context('OWN_CLIENT'),reqs(),{domain:'clientes',id:71}),'DATA_SCOPING_REQUIRED');
  const c=context('OWN_CLIENT',{own:true});assert.equal(c.grantsFor('clientes.view')[0].scope_code,'OWN_CLIENT');
  const ambiguous={...c,roles:[...c.roles,{id:99,codigo:'CLIENTE'}]};await check(svc.checkRecord(ambiguous,reqs(),{domain:'clientes',id:71}),'DATA_SCOPING_REQUIRED');
});
test('actualización exige transacción con mutex real y no acepta prueba de lectura anterior',async()=>{
  const svc=new DataScopingService({models:{}});await check(svc.lockClientForUpdate(context(),{id:1,payload:{telefono:'0'},transaction:{LOCK:{UPDATE:'UPDATE'}}}),'SCOPED_TRANSACTION_REQUIRED');
  const transaction={LOCK:{UPDATE:'UPDATE'}};let inside=false;
  await administrativeTransaction({Roles:{findAll:async()=>[{id:1,codigo:'SUPERADMIN',deletedAt:null}]},sequelize:{transaction:async fn=>fn(transaction)}},async({transaction})=>{inside=hasAdministrativeLock(transaction);});
  assert.equal(inside,true);assert.equal(hasAdministrativeLock(transaction),false);
});
test('composición solo permite lecturas declaradas; req.auth externo no evita authenticate',async()=>{
  const m=createRbacMiddleware();assert.throws(()=>m.authorizeCommercial('clientes.view',{domain:'clientes',operation:'update'}),TypeError);assert.throws(()=>m.authorizeCommercial('clientes.update',{domain:'clientes',operation:'detail'}),TypeError);
  const req={cookies:{},auth:context(),params:{cliente_id:1}},res={status(n){this.n=n;return this;},json(b){this.body=b;return this;}};let next=false;
  await m.authorizeCommercial('clientes.view',{domain:'clientes',operation:'detail'})(req,res,()=>next=true);assert.equal(next,false);assert.equal(res.n,401);
});
