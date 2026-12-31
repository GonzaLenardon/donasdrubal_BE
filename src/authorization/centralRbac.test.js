import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { AuthorizationService, resolveAuthorizationState, permissionRequirements, functionalDecision } from '../services/AuthorizationService.js';
import { createRbacMiddleware } from '../middlewares/rbac.js';
const require = createRequire(import.meta.url);
const catalogue = require('./rbac-catalog-v1.json');
process.env.SECRET = randomBytes(32).toString('hex');
const pid = code => catalogue.permissions.findIndex(p => p.code === code) + 1;
const role = (id, codigo) => ({ id, codigo, nombre: codigo, deletedAt: null });
const grant = (role_id, code, scope_code) => ({ role_id, permission_id: pid(code), scope_code });
function fixture() {
  return { users: [{ id: 71, nombre: 'Synthetic', email: 'synthetic@example.invalid', telefono: '', deletedAt: null, password: 'never-expose', salt: 'never-expose' }],
    roles: [role(11,'ADMINISTRADOR'),role(12,'INGENIERO'),role(13,'CLIENTE'),role(14,'SUPERADMIN'),role(15,'CUSTOM_TEST')],
    links: [{ user_id: 71, role_id: 11 },{ user_id: 71, role_id: 12 }],
    permissions: catalogue.permissions.map((p,i) => ({ id: i+1, nombre: p.code })),
    grants: [grant(11,'clientes.view','GLOBAL'),grant(12,'clientes.view','LINKED_CLIENTS'),grant(12,'clientes.update','LINKED_CLIENTS'),grant(12,'stock.view','NOT_APPLICABLE')] };
}
const context = state => resolveAuthorizationState(state, 71);
const decision = (state,permissions,options) => functionalDecision(context(state),permissionRequirements(permissions,options));
const token = (body = {}, opts = {}) => jwt.sign({ id:71, email:'old@example.invalid', rol:'Superadmin', ...body }, process.env.SECRET, { expiresIn:'5m', ...opts });
const response = () => ({ statusCode: 200, status(n) {this.statusCode=n;return this;}, json(body) {this.body=body;return this;} });
const invoke = async (middleware,req) => {const res=response();let passed=false;await middleware(req,res,()=>{passed=true;});return {res,passed};};
function middleware(state = fixture()) {
  let calls=0;
  const api=createRbacMiddleware({resolve:async id=>{calls++;return resolveAuthorizationState(state,id);}});
  return { ...api, calls:()=>calls, request:()=>({cookies:{Token:token()}}) };
}

test('sin autenticación; req.user/req.auth falsificados no autentican',async()=>{
  const m=middleware(),req={user:{id:71,rol:'Superadmin'},auth:{isSuperadmin:true}};
  assert.equal((await invoke(m.authenticate,req)).res.statusCode,401);
  assert.equal((await invoke(m.authorize('clientes.view'),req)).res.statusCode,401);assert.equal(m.calls(),0);
});
test('JWT inválido, vencido, futuro, otra firma, sin ID o ID ambiguo son 401',async()=>{
  const m=middleware();for(const t of ['bad',token({}, {expiresIn:-1}),token({nbf:Math.floor(Date.now()/1000)+600}),jwt.sign({id:71},'different-synthetic'),token({id:null}),token({id:'01'})]) {
    assert.equal((await invoke(m.authenticate,{cookies:{Token:t}})).res.statusCode,401);
  }assert.equal(m.calls(),0);
});
test('cuenta inexistente o soft-deleted es 401 con token vigente',async()=>{
  for(const removed of [false,true]){const state=fixture();if(removed)state.users[0].deletedAt=new Date();else state.users=[];
    const m=middleware(state);assert.equal((await invoke(m.authenticate,m.request())).res.statusCode,401);}
});
test('autenticación conserva req.user compatible pero roles/permisos del JWT no autorizan',async()=>{
  const state=fixture();state.grants=[];const m=middleware(state),req=m.request();
  assert.equal((await invoke(m.authenticate,req)).passed,true);assert.equal(req.user.rol,'Superadmin');assert.equal(req.user.email,'synthetic@example.invalid');assert.equal(req.auth.isSuperadmin,false);
  assert.equal((await invoke(m.authorize('clientes.view'),req)).res.statusCode,403);assert.equal('password' in req.auth.user,false);assert.equal('salt' in req.auth.user,false);
});
test('usuario sin roles y rol sin permisos: identidad válida sin capacidades',async()=>{
  for(const links of [[],[{user_id:71,role_id:15}]]){const state=fixture();state.links=links;const m=middleware(state),req=m.request();assert.equal((await invoke(m.authenticate,req)).passed,true);assert.deepEqual(req.auth.permissions,[]);assert.equal((await invoke(m.authorize('clientes.view'),req)).res.statusCode,403);}
});
test('multirrol acumula IDs sin duplicación y conserva dos procedencias para el mismo permiso',()=>{
  const ctx=context(fixture());assert.deepEqual(ctx.permissions,['clientes.update','clientes.view','stock.view']);assert.equal(ctx.grantsFor('clientes.view').length,2);
  assert.deepEqual(ctx.grantsFor('clientes.view').map(g=>[g.role.codigo,g.scope_code]),[['ADMINISTRADOR','GLOBAL'],['INGENIERO','LINKED_CLIENTS']]);
  assert.equal(ctx.grantsFor('clientes.update')[0].restriction,catalogue.permissions.find(p=>p.code==='clientes.update').restriction);
});
test('roles eliminados no conceden; códigos inválidos, ambiguos o relaciones huérfanas fallan cerrados',()=>{
  const state=fixture();state.roles[1].deletedAt=new Date();assert.equal(context(state).has('clientes.update'),false);
  state.roles[0].codigo='';assert.throws(()=>context(state),{code:'AMBIGUOUS_ROLES'});
  const duplicate=fixture();duplicate.roles.push(role(19,'ADMINISTRADOR'));assert.throws(()=>context(duplicate),{code:'AMBIGUOUS_ROLE_CODE'});
  const orphan=fixture();orphan.links.push({user_id:71,role_id:999});assert.throws(()=>context(orphan),{code:'AMBIGUOUS_ROLES'});
});
test('concesión de lectura GLOBAL no amplía actualización LINKED_CLIENTS',()=>{
  const state=fixture();assert.equal(decision(state,'clientes.view').allowed,true);
  const update=decision(state,'clientes.update');assert.equal(update.functional,true);assert.equal(update.allowed,false);assert.equal(update.reason,'DATA_SCOPING_REQUIRED');assert.equal(update.recordAuthorized,false);
  assert.equal(update.concessions[0].grants[0].scope_code,'LINKED_CLIENTS');
});
test('AND exige todas las capacidades y sus propios alcances; OR elige una rama completa',()=>{
  const state=fixture();assert.equal(decision(state,['clientes.view','stock.view'],{mode:'AND'}).allowed,true);
  assert.equal(decision(state,['clientes.view','facturas.create'],{mode:'AND'}).allowed,false);
  assert.equal(decision(state,['clientes.view','clientes.update'],{mode:'AND'}).allowed,false);
  const or=decision(state,['clientes.update','stock.view'],{mode:'OR'});assert.equal(or.allowed,true);assert.deepEqual(or.usableConcessions.map(e=>e.permission),['stock.view']);
  assert.equal(decision(state,['clientes.update','facturas.create'],{mode:'OR'}).allowed,false);
});
test('configuración vacía, identificador desconocido/inválido y modo implícito/inválido se rechazan al declarar',()=>{
  for(const [p,o]of [[[],{}],['',{}],['AUDIT_READ',{}],['custom.not_registered',{}],[['clientes.view'],{}],['clientes.view',{mode:'X'}],['clientes.view',{bypass:true}],['clientes.view',null],[null,{}]])assert.throws(()=>permissionRequirements(p,o),TypeError);
});
test('concesiones desconocidas, incompatibles o futuras no habilitan; no anulan otra concesión válida',()=>{
  const state=fixture();state.grants.push(grant(11,'clientes.update','NOT_APPLICABLE'),grant(11,'compras.cancel','GLOBAL'),{role_id:11,permission_id:999,scope_code:'GLOBAL'});
  state.permissions.push({id:999,nombre:'custom.not_registered'});const ctx=context(state);
  assert.equal(ctx.has('custom.not_registered'),false);assert.equal(ctx.has('compras.cancel'),false);assert.equal(ctx.grantsFor('clientes.update').length,1);assert.equal(ctx.has('clientes.view'),true);
});
test('alias AUDIT_READ conserva capacidad sin permitir duplicidad canónica',()=>{
  const state=fixture(),p=state.permissions.find(p=>p.nombre==='audit.view');p.nombre='AUDIT_READ';state.grants.push(grant(11,'audit.view','GLOBAL'));
  assert.equal(context(state).has('audit.view'),true);state.permissions.push({id:1000,nombre:'audit.view'});assert.equal(context(state).has('audit.view'),false);
});
test('Administrador sin concesión no recibe permiso implícito',()=>{
  const state=fixture();state.links=[{user_id:71,role_id:11}];state.grants=[];assert.equal(context(state).isSuperadmin,false);assert.equal(decision(state,'clientes.view').allowed,false);
});
test('SUPERADMIN sin grants, posterior a otro rol y con nombre visible modificado',()=>{
  const state=fixture();state.roles[3].nombre='Etiqueta libre';state.links.push({user_id:71,role_id:14});state.grants=[];
  const ctx=context(state);assert.equal(ctx.isSuperadmin,true);assert.equal(ctx.permissions.length,162);assert.equal(ctx.has('compras.cancel'),false);assert.equal(ctx.has('usuarios.delete'),false);
  assert.equal(decision(state,'clientes.update').allowed,true);assert.equal(ctx.grantsFor('clientes.update')[0].source,'SUPERADMIN');
});
test('SUPERADMIN eliminado o permiso canónico ausente no se resuelve por ID/nombre',()=>{
  const state=fixture();state.links=[{user_id:71,role_id:14}];state.roles[3].deletedAt=new Date();assert.equal(context(state).isSuperadmin,false);
  state.roles[3].deletedAt=null;state.permissions=state.permissions.filter(p=>p.nombre!=='clientes.view');assert.equal(context(state).has('clientes.view'),false);
});
test('contexto y concesiones son inmutables y no son prueba de acceso a un registro',()=>{
  const ctx=context(fixture());assert.throws(()=>ctx.grantsFor('clientes.update')[0].scope_code='GLOBAL',TypeError);assert.throws(()=>ctx.permissions.push('custom.x'),TypeError);
  assert.equal(ctx.grantsFor('__proto__').length,0);assert.equal(ctx.has('toString'),false);assert.equal(decision(fixture(),'clientes.view').recordAuthorized,false);
});
test('caché solo por petición: una resolución incluso authenticate/authorize repetidos o concurrentes',async()=>{
  const m=middleware(),req=m.request();await Promise.all([invoke(m.authenticate,req),invoke(m.authenticate,req)]);
  assert.equal((await invoke(m.authorize('clientes.view'),req)).passed,true);assert.equal((await invoke(m.authorize('stock.view'),req)).passed,true);assert.equal(m.calls(),1);
});
test('JWT anterior reconoce revocación/cambio de permiso y revocación de rol en la siguiente petición',async()=>{
  const state=fixture(),m=middleware(state),signed=token();const req=()=>({cookies:{Token:signed}});
  let r=req();await invoke(m.authenticate,r);assert.equal((await invoke(m.authorize('clientes.view'),r)).passed,true);
  state.grants=state.grants.filter(g=>g.permission_id!==pid('clientes.view'));r=req();await invoke(m.authenticate,r);assert.equal((await invoke(m.authorize('clientes.view'),r)).res.statusCode,403);
  state.grants.push(grant(11,'clientes.view','GLOBAL'));state.links=[];r=req();await invoke(m.authenticate,r);assert.equal((await invoke(m.authorize('clientes.view'),r)).res.statusCode,403);assert.equal(m.calls(),3);
});
test('fallo de consulta devuelve 503 sin SQL, credenciales ni reutilizar contexto viejo',async()=>{
  let broken=false;const m=createRbacMiddleware({resolve:async()=>{if(broken)throw new Error('SQL password=synthetic');return context(fixture());}});
  const a={cookies:{Token:token()}};await invoke(m.authenticate,a);broken=true;const b={cookies:{Token:a.cookies.Token},auth:a.auth};const r=await invoke(m.authenticate,b);
  assert.equal(r.res.statusCode,503);assert.doesNotMatch(JSON.stringify(r.res.body),/SQL|password|synthetic/);assert.equal(b.auth,undefined);
});
test('cambiar cookie tras authenticate no permite reutilizar contexto',async()=>{
  const m=middleware(),req=m.request();await invoke(m.authenticate,req);req.cookies.Token='changed';assert.equal((await invoke(m.authorize('clientes.view'),req)).res.statusCode,401);
});
test('sesión retirada invalida la caché de esa petición y errores del handler no se convierten en errores RBAC',async()=>{
  const m=middleware(),req=m.request(),original=req.cookies.Token;await invoke(m.authenticate,req);delete req.cookies.Token;
  assert.equal((await invoke(m.authenticate,req)).res.statusCode,401);req.cookies.Token=original;assert.equal((await invoke(m.authorize('clientes.view'),req)).res.statusCode,401);
  await invoke(m.authenticate,req);const error=new Error('synthetic-handler');await assert.rejects(m.authorize('clientes.view')(req,response(),()=>{throw error;}),e=>e===error);
});
test('todas las políticas registradas de pertenencia activa permanecen cerradas sin evaluador',()=>{
  const registry=require('./rbac-policy-registry-v1.json');let checked=0;
  for(const p of catalogue.permissions.filter(p=>p.implementation==='ACTIVE'))for(const scope of registry.compatibility[p.code]||[]){
    if(['GLOBAL','NOT_APPLICABLE'].includes(scope))continue;
    const state=fixture();state.grants=[grant(11,p.code,scope)];const result=decision(state,p.code);
    assert.equal(result.functional,true);assert.equal(result.allowed,false);assert.equal(result.reason,'DATA_SCOPING_REQUIRED');checked++;
  }assert.ok(checked>20);
});
test('servicio usa snapshot consistente y atributos seguros; mismo helper de lectura sin FOR UPDATE',async()=>{
  const state=fixture(),calls=[];const models={};for(const [name,key]of Object.entries({Users:'users',Roles:'roles',UserRoles:'links',Permissions:'permissions',RolePermissions:'grants'}))models[name]={findAll:async options=>{calls.push({name,options});return state[key];}};
  let settings;const tx={LOCK:{UPDATE:'UPDATE'}};const service=new AuthorizationService({models,sequelize:{transaction:async(options,fn)=>{settings=options;return fn(tx);}}});
  assert.equal((await service.resolve(71)).has('clientes.view'),true);assert.deepEqual(settings,{readOnly:true,isolationLevel:'REPEATABLE READ'});assert.equal(calls.length,5);assert.ok(calls.every(c=>c.options.transaction===tx&&!c.options.lock));assert.ok(!calls.find(c=>c.name==='Users').options.attributes.includes('password'));
  await assert.rejects(service.resolve('invalid'),{status:401});
});
