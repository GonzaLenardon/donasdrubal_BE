import { createHash, createPrivateKey, createPublicKey, randomUUID, sign, verify } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fail, fields, text, validId } from './administrativePolicy.js';

export const canonical = (value) => JSON.stringify(normalize(value));
function normalize(value) {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key,normalize(value[key])]));
  return value;
}
export const fingerprint = (value) => createHash('sha256').update(canonical(value)).digest('hex');
export const equal = (a,b) => isDeepStrictEqual(normalize(a),normalize(b));
export const uuid = (value) => {
  if (typeof value!=='string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)) fail('INVALID_OPERATION_ID','Identificador de operación inválido',400);
  return value;
};
export const label = (value,name) => {
  const result=text(value,name,200);
  if(/[\x00-\x1f\x7f]/.test(result))fail('INVALID_OPERATOR','Referencia administrativa inválida',400);
  return result;
};
export function referenceOf(input, requireAuthority=true) {
  if (!input?.identity || !/^[a-f0-9-]{36}$/i.test(input.identity.uuid || '') || typeof input.identity.database_name!=='string' || !input.identity.database_name || typeof input.identity.version!=='string' || !/^[a-f0-9]{64}$/.test(input.environmentDigest||'')) fail('INVALID_TARGET_REFERENCE','Referencia de destino inválida',400);
  const reference={identity:{uuid:input.identity.uuid,version:input.identity.version,database_name:input.identity.database_name},environmentDigest:input.environmentDigest};
  if (input.bootstrapAuthority) {
    const id=label(input.bootstrapAuthority.id,'authority');
    let key;
    try {key=createPublicKey(input.bootstrapAuthority.publicKey);}catch{fail('INVALID_AUTHORITY','Clave pública inválida',400);}
    if(key.asymmetricKeyType!=='ed25519')fail('INVALID_AUTHORITY','Se requiere una autoridad Ed25519',400);
    reference.authority={id,key,tag:createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex')};
  } else if(requireAuthority) fail('AUTHORITY_NOT_CONFIGURED','Falta configurar la autoridad del responsable para 2.4.B',409);
  return reference;
}
const dates = (created,expires,now,maxSeconds) => {
  const start=Date.parse(created),end=Date.parse(expires);
  if(!Number.isFinite(start)||!Number.isFinite(end)||start>now+5000||end<=start||end-start>maxSeconds*1000)fail('INVALID_PLAN_TIME','Vigencia inválida',400);
  if(now>=end)fail('PLAN_EXPIRED','El plan o su aprobación vencieron',409);
};
export function validatePlan(plan,reference,{now=Date.now(),userId=plan?.userId,confirmPlan=plan?.operationId}={}) {
  fields(plan,['version','kind','operationId','createdAt','expiresAt','identity','environmentDigest','authority','operator','userId','snapshot','warnings']);
  if(plan.version!==1||plan.kind!=='initial_superadmin_bootstrap')fail('INVALID_BOOTSTRAP_PLAN','Plan inválido',400);
  uuid(plan.operationId);dates(plan.createdAt,plan.expiresAt,now,900);
  if(validId(userId)!==validId(plan.userId)||confirmPlan!==plan.operationId)fail('PLAN_TARGET_MISMATCH','Plan y cuenta objetivo no coinciden',403);
  if(!equal(plan.identity,reference.identity)||plan.environmentDigest!==reference.environmentDigest||!equal(plan.authority,{id:reference.authority?.id,tag:reference.authority?.tag}))fail('PLAN_TARGET_MISMATCH','El plan corresponde a otra referencia o autoridad',403);
  if(!plan.operator||!plan.snapshot||plan.snapshot.target?.id!==plan.userId||!Array.isArray(plan.warnings))fail('INVALID_BOOTSTRAP_PLAN','Contexto de plan inválido',400);
  label(plan.operator.reference,'operator');
  return plan;
}
export function approvePlan(plan,reference,{privateKey,approvedBy,reviewedWarnings,confirmPlan,userId,now=Date.now()}={}) {
  validatePlan(plan,reference,{now,userId,confirmPlan});
  const expected=plan.warnings.map(w=>w.code).sort();
  if(!equal([...(reviewedWarnings||[])].sort(),expected))fail('WARNINGS_NOT_REVIEWED','Deben revisarse todas las advertencias del plan',403);
  let key;
  try{key=createPrivateKey(privateKey);}catch{fail('INVALID_AUTHORITY','Clave privada inválida',400);}
  if(key.asymmetricKeyType!=='ed25519'||!createPublicKey(key).export({type:'spki',format:'der'}).equals(reference.authority.key.export({type:'spki',format:'der'})))fail('INVALID_AUTHORITY','La clave no pertenece a la autoridad configurada',403);
  const body={version:1,phase:'2.4.B',id:randomUUID(),planId:plan.operationId,planDigest:fingerprint(plan),identity:plan.identity,userId:plan.userId,authorityId:reference.authority.id,approvedBy:label(approvedBy,'approvedBy'),reviewedWarnings:expected,initialBootstrap:true,approvedAt:new Date(now).toISOString(),expiresAt:new Date(Math.min(Date.parse(plan.expiresAt),now+600000)).toISOString()};
  return {...body,signature:sign(null,Buffer.from(canonical(body)),key).toString('base64')};
}
export function validateApproval(plan,approval,reference,{now=Date.now(),userId,confirmPlan,operator}={}) {
  validatePlan(plan,reference,{now,userId,confirmPlan});
  fields(approval,['version','phase','id','planId','planDigest','identity','userId','authorityId','approvedBy','reviewedWarnings','initialBootstrap','approvedAt','expiresAt','signature']);
  const {signature,...body}=approval;
  uuid(approval.id);
  let signatureValid=false;
  try{signatureValid=verify(null,Buffer.from(canonical(body)),reference.authority.key,Buffer.from(signature,'base64'));}catch{}
  if(!signatureValid)fail('BOOTSTRAP_APPROVAL_REQUIRED','Aprobación firmada inválida o ausente',403);
  dates(body.approvedAt,body.expiresAt,now,600);
  if(body.version!==1||body.phase!=='2.4.B'||body.initialBootstrap!==true||body.planId!==plan.operationId||body.planDigest!==fingerprint(plan)||body.userId!==plan.userId||!equal(body.identity,reference.identity)||body.authorityId!==reference.authority.id||!equal(body.reviewedWarnings,plan.warnings.map(w=>w.code).sort())||Date.parse(body.expiresAt)>Date.parse(plan.expiresAt))fail('BOOTSTRAP_APPROVAL_REQUIRED','La aprobación no corresponde al plan exacto',403);
  if(label(operator.reference,'operator')!==plan.operator.reference||operator.osUser!==plan.operator.osUser||operator.host!==plan.operator.host)fail('OPERATOR_MISMATCH','El ejecutor no coincide con el operador planificado',403);
  label(body.approvedBy,'approvedBy');
  return body;
}
