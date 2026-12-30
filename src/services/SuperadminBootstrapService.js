import { Op } from 'sequelize';
import { randomUUID } from 'node:crypto';
import { administrativeTransaction } from '../authorization/administrativeTransaction.js';
import { fail, validId, roleCodeValid } from '../authorization/administrativePolicy.js';
import { equal, label, validateApproval } from '../authorization/superadminBootstrapProtocol.js';

export const BOOTSTRAP_ACTION='SUPERADMIN_BOOTSTRAP';
const json = (value) => JSON.parse(JSON.stringify(value?.get ? value.get({plain:true}) : value));
const values = (value) => {
  if(value==null)return {};
  if(typeof value==='string'){try{return JSON.parse(value);}catch{fail('AMBIGUOUS_BOOTSTRAP_HISTORY','Historial de autorización ambiguo',409);}}
  return value;
};
export class SuperadminBootstrapService {
  constructor({models,sequelize,audit,now=()=>Date.now(),uuid=randomUUID,onLocked=null}) {
    this.models=models;this.db=sequelize;this.audit=audit;this.now=now;this.uuid=uuid;this.onLocked=onLocked;
  }
  async identity(transaction=null) {
    return (await this.db.query('SELECT @@server_uuid AS uuid, VERSION() AS version, DATABASE() AS database_name',{transaction}))[0][0];
  }
  async state(userId=null,transaction=null,locked=false) {
    const {Roles,Users,UserRoles,RolePermissions,AuditLogs,Clientes,ClienteIngenieros}=this.models;
    const lock=locked?{lock:transaction.LOCK.UPDATE}:{};
    const roles=await Roles.findAll({attributes:['id','codigo','nombre','deletedAt','createdAt','updatedAt'],paranoid:false,order:[['id','ASC']],transaction,...lock});
    const matches=roles.filter(role=>role.codigo==='SUPERADMIN');
    const role=matches.length===1?matches[0]:null;
    const members=role?await UserRoles.findAll({where:{role_id:role.id},order:[['user_id','ASC']],transaction,...lock}):[];
    const ids=[...new Set([...(userId===null?[]:[validId(userId)]),...members.map(row=>row.user_id)])].sort((a,b)=>a-b);
    const users=ids.length?await Users.findAll({attributes:['id','nombre','email','createdAt','updatedAt','deletedAt'],where:{id:{[Op.in]:ids}},paranoid:false,order:[['id','ASC']],transaction,...lock}):[];
    const target=userId===null?null:users.find(row=>row.id===userId);
    const links=userId===null?[]:await UserRoles.findAll({where:{user_id:userId},order:[['role_id','ASC']],transaction,...lock});
    const grants=role?await RolePermissions.findAll({where:{role_id:role.id},order:[['permission_id','ASC']],transaction,...lock}):[];
    const events=await AuditLogs.findAll({attributes:['id','module','action','entity_type','entity_id','status','old_values','new_values'],
      where:{[Op.or]:[{action:{[Op.in]:[BOOTSTRAP_ACTION,'ASSIGN_ROLE','REVOKE_ROLE']}},{entity_type:'user_roles',action:{[Op.in]:['CREATE','DELETE','UPDATE']}}]},order:[['id','ASC']],transaction,...lock});
    const history=events.filter(event=>{
      if(event.status==='FAILURE')return false;
      if(event.action===BOOTSTRAP_ACTION)return true;
      const old=values(event.old_values),next=values(event.new_values);
      return [old,next].some(v=>v.role_code==='SUPERADMIN'||(role&&v.role_id===role.id));
    });
    const commercial=userId===null?{clients:[],engineerLinks:[]}:{
      clients:(await Clientes.findAll({attributes:['id','tipo_registro','deletedAt'],where:{user_id:userId},paranoid:false,order:[['id','ASC']],transaction,...lock})).map(json),
      engineerLinks:(await ClienteIngenieros.findAll({attributes:['cliente_id','user_id','es_principal'],where:{user_id:userId},order:[['cliente_id','ASC']],transaction,...lock})).map(json),
    };
    const targetRoles=links.map(link=>roles.find(r=>r.id===link.role_id));
    return {roles,matches,role,members,users,target,links,grants,history,targetRoles,commercial};
  }
  roleValid(state) {
    if(state.matches.length!==1||state.role?.deletedAt)fail('SUPERADMIN_UNAVAILABLE','El rol SUPERADMIN debe existir, ser único y vigente',409);
    if(state.grants.length)fail('SUPERADMIN_INDIVIDUAL_GRANTS','SUPERADMIN no puede tener concesiones individuales',409);
  }
  initial(state) {
    this.roleValid(state);
    if(state.history.length)fail('BOOTSTRAP_CLOSED','Existe evidencia previa; el bootstrap inicial está cerrado',409);
    if(state.members.length)fail('BOOTSTRAP_CLOSED','Existen asignaciones previas, incluso a cuentas inactivas; se requiere revisión excepcional',409);
  }
  targetValid(state) {
    if(!state.target||state.target.deletedAt)fail('TARGET_NOT_ACTIVE','La cuenta objetivo no existe o no está vigente',409);
    if(state.targetRoles.some(role=>!role||!roleCodeValid(role.codigo)||state.roles.filter(other=>other.codigo===role.codigo).length!==1))fail('AMBIGUOUS_TARGET_ROLES','La cuenta tiene asignaciones ambiguas',409);
  }
  snapshot(state) {
    return {role:json(state.role),target:json(state.target),roles:state.targetRoles.map(json),commercial:state.commercial};
  }
  warnings(state) {
    const result=[{code:'LEGACY_LOGIN_FIRST_ROLE',message:'El login todavía utiliza el primer rol; este bootstrap no activa enforcement general.'}];
    if(state.targetRoles.some(r=>!r.deletedAt))result.push({code:'EXISTING_ROLES',message:'Se conservarán los roles vigentes existentes.'});
    if(state.targetRoles.some(r=>r.deletedAt))result.push({code:'INACTIVE_ROLE_LINKS',message:'Se conservarán relaciones históricas con roles eliminados lógicamente.'});
    if(state.commercial.clients.length)result.push({code:'COMMERCIAL_RELATIONS',message:'Existen referencias comerciales; en prospectos user_id puede ser creador y no acredita titularidad.'});
    if(state.commercial.engineerLinks.length)result.push({code:'CLIENT_ENGINEER_RELATIONS',message:'Existen vínculos de atención comercial que requieren revisión.'});
    return result;
  }
  async status(reference) {
    if(!equal(await this.identity(),reference.identity))fail('BOOTSTRAP_TARGET_MISMATCH','La conexión no coincide con el destino verificado',403);
    const state=await this.state();
    return {identity:reference.identity,role:{exists:state.matches.length>0,unique:state.matches.length===1,active:!!state.role&&!state.role.deletedAt,individualGrants:state.grants.length},
      assignments:{total:state.members.length,active:state.members.filter(link=>state.users.some(u=>u.id===link.user_id&&!u.deletedAt)).length},
      previousPrivilegedEvidence:state.history.length,initialState:state.matches.length===1&&!state.role.deletedAt&&!state.grants.length&&!state.members.length&&!state.history.length,
      authorityConfigured:!!reference.authority,targetSelected:false,executionAuthorized:false};
  }
  async plan(reference,{userId,operator,ttlSeconds=600}) {
    userId=validId(userId,'user_id');label(operator.reference,'operator');
    if(!reference.authority)fail('AUTHORITY_NOT_CONFIGURED','Falta configurar la autoridad del responsable',409);
    if(!Number.isInteger(ttlSeconds)||ttlSeconds<60||ttlSeconds>900)fail('INVALID_PLAN_TIME','Vigencia permitida: 60 a 900 segundos',400);
    if(!equal(await this.identity(),reference.identity))fail('BOOTSTRAP_TARGET_MISMATCH','La conexión no coincide con el destino verificado',403);
    const state=await this.state(userId);this.initial(state);this.targetValid(state);
    const now=this.now();
    return {version:1,kind:'initial_superadmin_bootstrap',operationId:this.uuid(),createdAt:new Date(now).toISOString(),expiresAt:new Date(now+ttlSeconds*1000).toISOString(),
      identity:reference.identity,environmentDigest:reference.environmentDigest,authority:{id:reference.authority.id,tag:reference.authority.tag},
      operator,userId,snapshot:this.snapshot(state),warnings:this.warnings(state)};
  }
  event(plan,approval,operator,status,code=null,transaction=null) {
    return {actor:{type:'system'},module:'AUTH',action:status==='SUCCESS'?BOOTSTRAP_ACTION:'SUPERADMIN_BOOTSTRAP_REJECT',
      entityType:'superadmin_bootstrap',entityId:String(plan.userId),status,transaction,
      description:status==='SUCCESS'?'Bootstrap inicial autorizado por CLI':'Intento de bootstrap rechazado: '+code,
      newValues:{source:'explicit_cli',operation_id:plan.operationId,approval_id:approval.id,target_user_id:plan.userId,role_code:'SUPERADMIN',
        authority_id:approval.authorityId,approved_by:approval.approvedBy,operator_reference:operator.reference,os_account:operator.osUser,host:operator.host,
        instance_uuid:plan.identity.uuid,database_name:plan.identity.database_name}};
  }
  async execute(reference,{plan,approval,userId,confirmPlan,operator}) {
    let trusted=false;
    validateApproval(plan,approval,reference,{now:this.now(),userId,confirmPlan,operator});
    if(!equal(await this.identity(),reference.identity))fail('BOOTSTRAP_TARGET_MISMATCH','La conexión no coincide con el destino verificado',403);
    trusted=true;
    try {
      return await administrativeTransaction({sequelize:this.db,Roles:this.models.Roles},async({transaction})=>{
        if(this.onLocked)await this.onLocked({transaction,operationId:plan.operationId});
        validateApproval(plan,approval,reference,{now:this.now(),userId,confirmPlan,operator});
        if(!equal(await this.identity(transaction),reference.identity))fail('BOOTSTRAP_TARGET_MISMATCH','El destino cambió',403);
        const state=await this.state(plan.userId,transaction,true);this.roleValid(state);this.targetValid(state);
        if(state.history.length) {
          const receipt=state.history.length===1&&state.history[0].action===BOOTSTRAP_ACTION&&state.history[0].status==='SUCCESS'?values(state.history[0].new_values):null;
          if(receipt?.operation_id===plan.operationId&&receipt.approval_id===approval.id&&receipt.target_user_id===plan.userId&&receipt.instance_uuid===plan.identity.uuid&&receipt.database_name===plan.identity.database_name) {
            if(!state.members.some(link=>link.user_id===plan.userId))fail('BOOTSTRAP_RECOVERY_REQUIRED','La operación existe pero su asignación cambió; no se recupera automáticamente',409);
            return {result:'already_executed',operationId:plan.operationId,userId:plan.userId};
          }
          fail('BOOTSTRAP_CLOSED','El bootstrap inicial ya fue utilizado; no es una herramienta de recuperación',409);
        }
        this.initial(state);
        if(!equal(this.snapshot(state),plan.snapshot)||!equal(this.warnings(state),plan.warnings))fail('BOOTSTRAP_STATE_CHANGED','La cuenta o sus relaciones cambiaron desde el plan',409);
        const before=state.links.map(row=>json(row)),where={user_id:plan.userId,role_id:state.role.id};
        await this.models.UserRoles.create(where,{transaction,administrativeAuditHandled:true});
        await this.audit.record(this.event(plan,approval,operator,'SUCCESS',null,transaction));
        const after=await this.state(plan.userId,transaction,true);
        const pairs=after.links.map(json);
        if(!equal(pairs,[...before,where].sort((a,b)=>a.role_id-b.role_id))||after.members.length!==1||after.members[0].user_id!==plan.userId||after.history.length!==1||after.history[0].action!==BOOTSTRAP_ACTION||after.grants.length)fail('BOOTSTRAP_POSTCONDITION','Postcondiciones inesperadas; operación revertida',500);
        return {result:'executed',operationId:plan.operationId,userId:plan.userId};
      });
    } catch(error) {
      const databaseCode=error.original?.code||error.code;
      const retryable=['ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT'].includes(databaseCode);
      const uncertain=['ECONNRESET','PROTOCOL_CONNECTION_LOST','ETIMEDOUT'].includes(databaseCode);
      const code=retryable?'BOOTSTRAP_RETRY_REQUIRED':uncertain?'BOOTSTRAP_OUTCOME_UNCERTAIN':(error.code||'BOOTSTRAP_FAILED');
      if(trusted)try{await this.audit.record(this.event(plan,approval,operator,'FAILURE',code));}catch{fail('AUDIT_UNAVAILABLE','No se pudo registrar el rechazo; no asumir que una respuesta perdida implica rollback',503);}
      if(retryable)fail(code,'Transacción abortada; reintentar explícitamente el mismo plan vigente',409);
      if(uncertain)fail(code,'Resultado de confirmación incierto; consultar estado y reintentar el mismo plan sin cambiar de cuenta',503);
      throw error;
    }
  }
}
