import { performanceMonitor } from "../perf-monitor.mjs";
import { diagnostics } from "../diagnostics-monitor.mjs";
import { getCurrentPosition, getLocationDiagnostics, isGeolocationAvailable, requestPreciseLocationPermission } from "../native-bridge.js";

const STATUS_LABELS = Object.freeze({good:"Correcto",warn:"Revisar",bad:"Error"});
let latestLocalChecks = [];
let latestLocalChecksAt = null;
function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}
function parseReports(content) {
  const reports = {};
  for (const pre of content.querySelectorAll("[data-health-report]")) {
    try { reports[pre.dataset.healthReport] = JSON.parse(pre.textContent || "{}"); } catch {}
  }
  return reports;
}
export function setLatestLocalChecks(checks = []) {
  latestLocalChecks = Array.isArray(checks) ? checks.map(item => ({ label:String(item?.label||""), status:String(item?.status||"neutral"), detail:String(item?.detail||"") })) : [];
  latestLocalChecksAt = latestLocalChecks.length ? new Date().toISOString() : null;
}
export function getLatestLocalChecks() { return latestLocalChecks.map(item => ({ ...item })); }
export function getLatestLocalChecksCapturedAt() { return latestLocalChecksAt; }
export function refreshHealthSummary(content, checks = latestLocalChecks) {
  const dashboard=content?.querySelector?.("[data-health-dashboard]");
  if(!dashboard)return false;
  const summary=summarizeHealthReports(parseReports(content),checks);
  const copy=dashboard.querySelector(".admin-health-hero-copy");
  const heading=copy?.querySelector("h3");
  const detail=copy?.querySelector("p");
  const state=dashboard.querySelector(".admin-health-overall-status");
  if(heading)heading.textContent=summary.status==="bad"?"El sistema necesita atención":summary.status==="warn"?"Hay aspectos para revisar":"Estado operativo correcto";
  if(detail)detail.textContent=summary.failures+" fallos entre apartados y comprobaciones · "+summary.warnings+" advertencias · "+summary.pendingEvents+" eventos pendientes";
  if(state){state.dataset.state=summary.status;state.textContent=summary.label;}
  return summary;
}
function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a,b)=>a-b);
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position), upper = Math.ceil(position);
  const value = sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
  return Number(value.toFixed(1));
}
export function summarizeGpsMeasurements(records = [], currentTracking = null) {
  const accepted = records.filter(item=>item.type==="mark"&&item.name==="gps.fix.accepted");
  const rejected = records.filter(item=>item.type==="mark"&&item.name==="gps.fix.rejected");
  const accuracy = accepted.map(item=>Number(item.details?.accuracyMeters)).filter(Number.isFinite);
  const ages = accepted.map(item=>Number(item.details?.ageMs)).filter(Number.isFinite);
  const reasons = {poorAccuracy:0,stale:0,implausibleJump:0,invalid:0};
  for (const item of rejected) {
    const code = Number(item.details?.reasonCode);
    if(code===1)reasons.poorAccuracy++;else if(code===2)reasons.stale++;else if(code===3)reasons.implausibleJump++;else reasons.invalid++;
  }
  const writes=records.filter(item=>item.type==="measure"&&item.name==="gps.location.write");
  const firstFix=records.filter(item=>item.type==="measure"&&item.name==="gps.fix.first");
  const manual=records.filter(item=>item.type==="measure"&&item.name==="gps.manual.diagnostic");
  const latest=manual.at(-1)||null;
  const manualAccuracy=Number(latest?.details?.accuracyMeters);
  const manualFailed=Number(latest?.details?.failed)===1;
  const manualQuality=Number.isFinite(manualAccuracy)&&manualAccuracy>0?(manualAccuracy<=25?"Alta":manualAccuracy<=75?"Media":manualAccuracy<=150?"Baja":"Inaceptable"):"Sin dato";
  const manualStatus=manualFailed?"bad":manualQuality==="Alta"?"good":manualQuality==="Media"?"warn":manualQuality==="Baja"?"warn":manualQuality==="Inaceptable"?"bad":"neutral";
  const tracking=currentTracking&&typeof currentTracking==="object"?{
    watchActive:currentTracking.watchActive===true,
    wantsOnline:currentTracking.wantsOnline===true,
    status:String(currentTracking.status||"Desconocido")
  }:null;
  return {
    acceptedFixes:accepted.length,rejectedFixes:rejected.length,
    accuracyP50Meters:percentile(accuracy,.5),accuracyP95Meters:percentile(accuracy,.95),
    fixAgeP95Ms:percentile(ages,.95),writeP95Ms:percentile(writes.map(item=>item.durationMs),.95),
    firstFixP50Ms:percentile(firstFix.map(item=>item.durationMs),.5),rejectionReasons:reasons,
    manualDiagnosticCount:manual.length,
    latestManualDiagnostic:latest?{
      accuracyMeters:Number.isFinite(manualAccuracy)&&manualAccuracy>0?Number(manualAccuracy.toFixed(1)):null,
      quality:manualQuality,status:manualStatus,provider:String(latest.details?.provider||"unknown"),durationMs:Number.isFinite(latest.durationMs)?Number(latest.durationMs.toFixed(1)):null,
      ageMs:Number.isFinite(Number(latest.details?.ageMs))?Number(latest.details.ageMs):null,sampleCount:Number.isFinite(Number(latest.details?.sampleCount))?Number(latest.details.sampleCount):null,freshSampleCount:Number.isFinite(Number(latest.details?.freshSampleCount))?Number(latest.details.freshSampleCount):null,staleSampleCount:Number.isFinite(Number(latest.details?.staleSampleCount))?Number(latest.details.staleSampleCount):0,attemptCount:Number.isFinite(Number(latest.details?.attemptCount))?Number(latest.details.attemptCount):null,errorCode:Number.isFinite(Number(latest.details?.lastErrorCode??latest.details?.errorCode))?Number(latest.details?.lastErrorCode??latest.details?.errorCode):null,targetAccuracyReached:Number(latest.details?.targetAccuracyReached)===1,failed:manualFailed
    }:null,
    trackingState:tracking
  };
}
export function summarizeDiagnosticErrors(events = []) {
  const groups=new Map();
  let total=0;
  for(const event of events) {
    if(!/error|unhandled_rejection/i.test(String(event?.type||"")))continue;
    total++;
    const details=event.details||{};
    const item={
      type:String(event.type||"unknown"),
      errorType:String(details.errorType||details.name||""),
      errorCode:String(details.errorCode||details.code||""),
      errorMessage:String(details.errorMessage||""),
      source:String(details.source||""),
      line:Number(details.line)||0,
      column:Number(details.column)||0
    };
    const key=JSON.stringify(item);
    const existing=groups.get(key);
    if(existing)existing.count++;
    else groups.set(key,{...item,count:1});
  }
  return {total,groups:[...groups.values()].sort((a,b)=>b.count-a.count)};
}
export function refreshDiagnosticReportData(report,{events=[],capacity=500,pendingCount=0,syncStatus="unknown",syncError="",lastUploadAt=null,lastAttempt=null}={}) {
  if(!report||typeof report!=="object")return report;
  const retained=Array.isArray(events)?events:[];
  const errorEvents=retained.filter(item=>{
    const type=String(item?.type||"");
    return type==="js.error"||type==="js.unhandled_rejection"||type==="console.error"||type==="console.warn"||type.endsWith(".error")||(type==="firebase.operation"&&String(item?.details?.action||"").endsWith(".error"));
  });
  const latest=errorEvents.at(-1)||null;
  const source=latest?.details?.source?String(latest.details.source)+(latest.details.line?":"+latest.details.line+":"+(latest.details.column||0):""):"";
  const latestError=latest?latest.type+" · "+(latest.details?.code||latest.details?.name||latest.details?.errorType||"")+(source?" · "+source:"")+" · "+new Date(latest.at).toLocaleTimeString("es-AR"):"No se registran errores ni advertencias en esta sesión.";
  const windowInfo={retainedEvents:retained.length,capacity,firstSequence:retained[0]?.seq??null,lastSequence:retained.at(-1)?.seq??null};
  const pending=Math.max(0,Number(pendingCount)||0);
  const errorSection=report.sections?.errors;
  if(errorSection?.data){
    Object.assign(errorSection.data,{
      retainedErrorAndWarningEvents:errorEvents.length,
      eventWindow:windowInfo,
      latestError,
      recentErrors:errorEvents.slice(-30).map(event=>({at:event.at,type:event.type,details:event.details})).reverse(),
      recentErrorSamples:Math.min(errorEvents.length,30),
      recentErrorSampleLimit:30,
      diagnosticQueue:{pending,status:String(syncStatus||"unknown"),lastError:String(syncError||"")}
    });
    errorSection.status=errorEvents.length?"warn":"good";
    errorSection.summary=errorEvents.length?errorEvents.length+" eventos de error/advertencia retenidos (máx. "+capacity+") · "+latestError:"No se registran errores ni advertencias en esta sesión.";
  }
  const sync=report.sections?.firebase?.data?.diagnosticsSync;
  if(sync)Object.assign(sync,{status:String(syncStatus||"unknown"),pendingEvents:pending,lastUploadAt,lastError:String(syncError||""),lastAttempt});
  const queueCheck=Array.isArray(report.checks)?report.checks.find(item=>item?.label==="Cola de diagnósticos"):null;
  if(queueCheck){
    const syncValue=String(syncStatus||"unknown");
    const syncFailure=/^http_[45]\d\d$/.test(syncValue);
    const queueWarn=pending>=20||(pending>0&&syncValue!=="ok");
    queueCheck.status=syncFailure?"bad":queueWarn?"warn":"good";
    queueCheck.detail=pending===0?"No hay eventos pendientes informados.":pending+" eventos pendientes · última sincronización: "+syncValue+(syncError?" · "+String(syncError).slice(0,120):"")+".";
  }
  report.recentDiagnosticEvents=retained;
  report.diagnosticErrors=summarizeDiagnosticErrors(retained);
  report.diagnosticWindow=windowInfo;
  return report;
}

export function summarizeHealthReports(reports = {}, checks = []) {
  const entries=Object.entries(reports);
  const sectionFailures=entries.filter(([,report])=>report.status==="bad");
  const sectionWarnings=entries.filter(([id,report])=>report.status==="warn"&&!(id==="fleet-gps"&&/inactivo en este dispositivo/i.test(report.summary||"")));
  const checkList=Array.isArray(checks)?checks:[];
  const checkFailures=checkList.filter(item=>item?.status==="bad");
  const checkWarnings=checkList.filter(item=>item?.status==="warn");
  const pending=Math.max(0,Number(reports.firebase?.data?.diagnosticsSync?.pendingEvents)||0);
  const syncStatus=String(reports.firebase?.data?.diagnosticsSync?.status||"unknown");
  const syncFailure=/^http_[45]\d\d$/.test(syncStatus);
  const pendingWarning=!syncFailure&&(pending>=20||(pending>0&&syncStatus!=="ok"));
  const hasQueueCheck=checkList.some(item=>item?.label==="Cola de diagnósticos");
  const failures=sectionFailures.length+checkFailures.length+(syncFailure&&!hasQueueCheck?1:0);
  const warnings=sectionWarnings.length+checkWarnings.length+(pendingWarning?1:0);
  const status=failures?"bad":warnings?"warn":"good";
  return {
    status,label:STATUS_LABELS[status],failures,warnings,pendingEvents:pending,
    sections:entries.length,checks:checkList.length,
    sectionFailures:sectionFailures.length,sectionWarnings:sectionWarnings.length,
    checkFailures:checkFailures.length,checkWarnings:checkWarnings.length,
    pendingWarning,countScope:"sections_and_checks"
  };
}
export function buildHealthExport({reports={},performance=[],performanceRecords=[],gpsQuality={},checks=latestLocalChecks,diagnostics=[],diagnosticsCapacity=500,diagnosticsSession={},geocodingCache=null,runtimeInfo={}}={}) {
  return JSON.stringify({
    application:"Dante Remises",capturedAt:new Date().toISOString(),
    scope:"Diagnóstico técnico de esta sesión. Incluye todos los registros técnicos disponibles en memoria; no incluye coordenadas, mensajes, documentos ni credenciales.",
    summary:summarizeHealthReports(reports,checks),sections:reports,
    performance,performanceRecords,gpsQuality,geocodingCache,runtimeInfo,checks,
    checksStatus:checks.length?"completed":"not_run",checksCapturedAt:checks.length?latestLocalChecksAt:null,
    diagnosticErrors:summarizeDiagnosticErrors(diagnostics),
    diagnosticWindow:{retainedEvents:diagnostics.length,capacity:diagnosticsCapacity,firstSequence:diagnostics[0]?.seq??null,lastSequence:diagnostics.at(-1)?.seq??null},
    diagnosticsSession,
    recentDiagnosticEvents:diagnostics
  },null,2);
}
function makeAction(doc,label,action,icon) {
  const button=element(doc,"button","admin-health-action",label);
  button.type="button";button.dataset.healthAction=action;
  if(icon)button.dataset.icon=icon;
  return button;
}
function diagnosticEventsCount(events) {
  return events.filter(item=>/error|unhandled_rejection|offline/i.test(item.type)).length;
}
export function enhanceAdminHealth(content) {
  if(!content)return false;
  const doc=content.ownerDocument;
  content.querySelector("[data-health-dashboard]")?.remove();
  const reports=parseReports(content);
  const summary=summarizeHealthReports(reports,latestLocalChecks);
  const dashboard=element(doc,"section","admin-health-dashboard");
  dashboard.dataset.healthDashboard="true";
  const hero=element(doc,"div","admin-health-hero");
  const copy=element(doc,"div","admin-health-hero-copy");
  copy.append(element(doc,"span","admin-health-kicker","CENTRO DE DIAGNÓSTICO"));
  copy.append(element(doc,"h3","",summary.status==="bad"?"El sistema necesita atención":summary.status==="warn"?"Hay aspectos para revisar":"Estado operativo correcto"));
  copy.append(element(doc,"p","",summary.failures+" fallos entre apartados y comprobaciones · "+summary.warnings+" advertencias · "+summary.pendingEvents+" eventos pendientes"));
  const state=element(doc,"span","admin-health-overall-status",summary.label);
  state.dataset.state=summary.status;
  hero.append(copy,state);
  dashboard.append(hero);
  const metrics=element(doc,"div","admin-health-metrics");
  const perf=performanceMonitor;
  const gps=summarizeGpsMeasurements(perf.records,reports["fleet-gps"]?.data?.gps);
  const perfSummary=perf.summary();
  const mapLoad=perfSummary.find(item=>item.name==="map.runtime.load");
  const geocodingCache=globalThis.window?.DanteGeocoding?.cacheStats||null;
  const recentErrors=diagnosticEventsCount(diagnostics.snapshot());
  const metricState=(kind,value)=> {
    if(kind==="pending") return value>0?"warn":"good";
    if(kind==="rejected") return value>0?"warn":"good";
    if(kind==="accuracy") return value===null?"neutral":value>150?"bad":value>75?"warn":"good";
    if(kind==="firstFix") return value===null?"neutral":value>20000?"bad":value>10000?"warn":"good";
    if(kind==="mapLoad") return value===null?"neutral":value>6000?"bad":value>3000?"warn":"good";
    if(kind==="errors") return value>0?"bad":"good";
    return value===null?"neutral":"good";
  };
  const metricsData=[
    ["Apartados",summary.sections,"neutral"],
    ["Eventos pendientes",summary.pendingEvents,metricState("pending",summary.pendingEvents)],
    ["Eventos de error/red retenidos",recentErrors,metricState("errors",recentErrors)],
    ["GPS aceptados",gps.acceptedFixes,metricState("count",gps.acceptedFixes)],
    ["GPS descartados",gps.rejectedFixes,metricState("rejected",gps.rejectedFixes)],
    ["Precisión GPS p95",gps.accuracyP95Meters===null?"Sin muestras":"±"+gps.accuracyP95Meters+" m",metricState("accuracy",gps.accuracyP95Meters)],
    ["Última prueba GPS",gps.latestManualDiagnostic?(gps.latestManualDiagnostic.accuracyMeters===null?"Sin posición":"±"+gps.latestManualDiagnostic.accuracyMeters+" m · "+gps.latestManualDiagnostic.quality):"No ejecutada",gps.latestManualDiagnostic?.status||"neutral"],
    ["Primera señal p50",gps.firstFixP50Ms===null?"Sin muestras":(gps.firstFixP50Ms/1000).toFixed(1)+" s",metricState("firstFix",gps.firstFixP50Ms)],
    ["Carga del mapa p95",mapLoad?Math.round(mapLoad.p95Ms)+" ms":"Sin muestras",metricState("mapLoad",mapLoad?.p95Ms??null)],
    ["Caché de direcciones",geocodingCache?String(geocodingCache.hits)+" aciertos":"Sin uso",metricState("cache",geocodingCache?.hits??null)]
  ];
  for(const [label,value,stateValue] of metricsData){const card=element(doc,"div","admin-health-metric");const number=element(doc,"strong","",value);number.dataset.state=stateValue;card.append(element(doc,"span","",label),number);metrics.append(card);}
  dashboard.append(metrics);
  const toolbar=element(doc,"div","admin-health-toolbar");
  toolbar.append(makeAction(doc,"Ejecutar comprobaciones","checks","activity"),makeAction(doc,"Reintentar sincronización","sync","refresh-cw"),makeAction(doc,"Limpiar registros locales","clear-local","trash-2"),makeAction(doc,"Copiar informe completo","copy-all","copy"),makeAction(doc,"Descargar informe JSON","download","download"),makeAction(doc,"Subir informe a Dropbox","dropbox-upload","upload-cloud"));
  dashboard.append(toolbar);
  const feedback=element(doc,"p","admin-health-feedback","Las comprobaciones son locales y de solo lectura; el reintento solo envía la cola de diagnósticos ya existente.");
  feedback.dataset.healthFeedback="true";dashboard.append(feedback);
  const checksPanel=element(doc,"div","admin-health-check-results");checksPanel.dataset.healthChecks="true";checksPanel.hidden=true;dashboard.append(checksPanel);
  const fullReport=element(doc,"textarea","admin-health-full-report");fullReport.dataset.healthFullReport="true";fullReport.readOnly=true;fullReport.hidden=true;
  const runtimeInfo={appVersion:globalThis.window?.DANTE_BUILD_INFO?.htmlVersion||"0.6.1",build:globalThis.window?.DANTE_BUILD_INFO||null,userAgent:String(globalThis.window?.navigator?.userAgent||"").slice(0,180),platform:globalThis.window?.Capacitor?.getPlatform?.()||"unknown"};
  const diagnosticEvents=diagnostics.snapshot();
  const diagnosticsSession={sessionId:diagnostics.sessionId,startedAt:diagnostics.startedAt,pendingCount:diagnostics.pendingCount,syncStatus:diagnostics.syncStatus,syncError:diagnostics.syncError,lastUploadAt:diagnostics.lastUploadAt,lastAttempt:diagnostics.lastAttempt};
  fullReport.value=buildHealthExport({reports,performance:perfSummary,performanceRecords:perf.records,gpsQuality:gps,checks:latestLocalChecks,geocodingCache,runtimeInfo,diagnostics:diagnosticEvents,diagnosticsCapacity:diagnostics.maxEvents,diagnosticsSession});
  dashboard.append(fullReport);
  const timeline=element(doc,"section","admin-health-timeline");
  timeline.append(element(doc,"h4","","Eventos relevantes de esta sesión"));
  const important=diagnosticEvents.filter(item=>/error|offline|unhandled_rejection|firebase\..*error/i.test(item.type)).slice(-6).reverse();
  if(!important.length)timeline.append(element(doc,"p","admin-health-timeline-empty","No hay incidentes relevantes registrados en esta sesión."));
  for(const item of important){
    const row=element(doc,"div","admin-health-timeline-row");
    const isError=/error|unhandled_rejection/i.test(item.type);
    const dot=element(doc,"span","admin-health-timeline-dot");dot.dataset.state=isError?"bad":"warn";
    const detail=element(doc,"div","admin-health-timeline-copy");
    const label=item.type.replace(/[._]/g," ");
    const context=[item.details?.name,item.details?.code,item.details?.source].filter(Boolean).join(" · ");
    detail.append(element(doc,"strong","",label),element(doc,"small","",context||"Evento registrado"));
    row.append(dot,detail,element(doc,"time","",new Date(item.at).toLocaleTimeString("es-AR")));
    timeline.append(row);
  }
  dashboard.append(timeline);
  content.prepend(dashboard);
  return true;
}
export async function acquireBestGpsFix({
  getCurrentPositionImpl=getCurrentPosition,
  targetAccuracyMeters=25,
  attempts=2,
  attemptTimeoutMs=20_000,
  enableLocationFallback=true,
  maxFixAgeMs=10_000,
  nowImpl=Date.now
}={}) {
  let best=null,sampleCount=0,freshSampleCount=0,staleSampleCount=0,lastError=null,attemptCount=0;
  const maxAttempts=Math.max(1,Math.min(5,Math.floor(Number(attempts)||2)));
  const timeout=Math.max(1_000,Number(attemptTimeoutMs)||20_000);
  const maxAge=Math.max(1_000,Number(maxFixAgeMs)||10_000);
  for(let index=0;index<maxAttempts;index++){
    attemptCount++;
    try{
      const position=await new Promise((resolve,reject)=>{
        getCurrentPositionImpl(resolve,reject,{
          enableHighAccuracy:true,maximumAge:0,timeout,
          enableLocationFallback:enableLocationFallback===true
        });
      });
      if(!position?.coords)continue;
      sampleCount++;
      const timestamp=Number(position.timestamp);
      const ageMs=Number(nowImpl())-timestamp;
      if(!Number.isFinite(timestamp)||!Number.isFinite(ageMs)||ageMs < -5_000||ageMs > maxAge){
        staleSampleCount++;
        continue;
      }
      freshSampleCount++;
      const accuracy=Number(position.coords.accuracy);
      if(!Number.isFinite(accuracy)||accuracy<=0)continue;
      if(!best||accuracy<Number(best.coords?.accuracy))best=position;
      if(accuracy<=targetAccuracyMeters){
        return {position,sampleCount,freshSampleCount,staleSampleCount,attemptCount,targetAccuracyReached:true,lastError};
      }
    }catch(error){
      lastError={code:String(error?.code||String(error?.message||"").split(":")[0]||""),name:String(error?.name||""),message:String(error?.message||"").slice(0,180)};
    }
  }
  if(best)return {position:best,sampleCount,freshSampleCount,staleSampleCount,attemptCount,targetAccuracyReached:Number(best.coords?.accuracy)<=targetAccuracyMeters,lastError};
  const error=new Error(lastError?.message||(staleSampleCount?"El proveedor sólo devolvió posiciones GPS desactualizadas.":"No se obtuvo ninguna posición GPS precisa tras "+attemptCount+" intentos."));
  error.code=lastError?.code||(staleSampleCount?"STALE_POSITION":"POSITION_UNAVAILABLE");
  error.name=lastError?.name||"GeolocationError";
  error.sampleCount=sampleCount;
  error.freshSampleCount=freshSampleCount;
  error.staleSampleCount=staleSampleCount;
  error.attemptCount=attemptCount;
  throw error;
}

export async function runLocalChecks(doc,content) {
  const win=doc.defaultView||globalThis.window||globalThis;
  const nav=win.navigator||{};
  const reports=parseReports(content);
  const checks=[];
  checks.push({label:"Conexión a Internet",status:nav.onLine===false?"bad":"good",detail:nav.onLine===false?"El navegador informa que está sin conexión.":"El navegador informa conexión disponible."});
  checks.push({label:"Contexto seguro",status:win.isSecureContext===false?"warn":"good",detail:win.isSecureContext===false?"Algunas APIs pueden estar restringidas.":"Contexto seguro o entorno nativo compatible."});
  const geolocationAvailable=isGeolocationAvailable();
  checks.push({label:"API de geolocalización",status:geolocationAvailable?"good":"bad",detail:geolocationAvailable?"El puente de ubicación está disponible.":"No se encontró un proveedor de geolocalización."});
  let permission="unknown";
  try { permission=(await nav.permissions?.query?.({name:"geolocation"}))?.state||"unknown"; } catch {}
  checks.push({label:"Estado web del permiso de ubicación",status:permission==="denied"?"bad":permission==="granted"?"good":"neutral",detail:permission==="prompt"?"Android/WebView informa “prompt”. No equivale a una denegación; esta consulta solo lee el estado web.": "Estado informado por Android/WebView: "+permission+"."});
  const gpsStarted=performance.now();
  let locationDiagnostics=null;
  try {
    locationDiagnostics=await getLocationDiagnostics();
    if(locationDiagnostics?.native===true) {
      const gpsReady=locationDiagnostics.hasGpsHardware===true&&locationDiagnostics.gpsProviderEnabled===true&&locationDiagnostics.finePermission===true;
      const satellitesUsed=Number(locationDiagnostics.satellitesUsedInFix),satellitesSeen=Number(locationDiagnostics.satellitesInView);
      const gnssHasFix=Number.isFinite(satellitesUsed)&&satellitesUsed>0;
      const gnssDetail=Number.isFinite(satellitesSeen)&&satellitesSeen>=0?" · estado GNSS "+(gnssHasFix?"con satélites en uso":satellitesSeen+" visibles, 0 en uso"):"";
      const satelliteCount=Number(locationDiagnostics.satellitesUsedInFix),satelliteView=Number(locationDiagnostics.satellitesInView);
      const satelliteDetail=Number.isFinite(satelliteView)&&satelliteView>=0?" · satélites GNSS usados/vistos: "+(Number.isFinite(satelliteCount)&&satelliteCount>=0?satelliteCount:"?")+"/"+satelliteView:" · satélites GNSS: aún sin telemetría";
      const lastFixAccuracy=Number(locationDiagnostics.lastFixAccuracyMeters);
      const lastFixAge=Number(locationDiagnostics.lastFixAgeMs);
      const lastFixProvider=String(locationDiagnostics.lastFixProvider||"desconocido");
      const lastFixDetail=Number.isFinite(lastFixAccuracy)&&lastFixAccuracy>0?" · última posición almacenada ±"+Math.round(lastFixAccuracy)+" m ("+lastFixProvider+", "+(Number.isFinite(lastFixAge)?Math.round(lastFixAge/1000)+" s":"antigüedad desconocida")+")":" · sin posición almacenada";
      const providerDetail="GNSS: "+(locationDiagnostics.hasGpsHardware?"hardware presente":"hardware no detectado")+" · proveedor GPS: "+(locationDiagnostics.gpsProviderEnabled?"activado":"desactivado")+" · permiso preciso: "+(locationDiagnostics.finePermission?"concedido":"no concedido")+" · proveedor de red: "+(locationDiagnostics.networkProviderEnabled?"disponible":"no disponible")+(locationDiagnostics.trackingServiceActive?" · servicio en primer plano activo":"")+satelliteDetail+gnssDetail+lastFixDetail;
      checks.push({label:"Proveedor GPS GNSS del dispositivo",status:!gpsReady?"bad":gnssHasFix?"good":"warn",detail:providerDetail});
    } else {
      checks.push({label:"Proveedor GPS GNSS del dispositivo",status:"neutral",detail:"La plataforma web no expone el estado del proveedor GNSS nativo."});
    }
  } catch(error) {
    checks.push({label:"Proveedor GPS GNSS del dispositivo",status:"bad",detail:"No se pudo consultar el estado nativo del GPS: "+String(error?.message||error).slice(0,120)});
  }
  try {
    const permitted=await requestPreciseLocationPermission();
    checks.push({label:"Permiso nativo de ubicación precisa",status:permitted?"good":"bad",detail:permitted?"Capacitor confirmó el permiso de ubicación precisa.":"Capacitor no confirmó el permiso de ubicación precisa."});
    if(!permitted) {
      performanceMonitor.record("gps.manual.diagnostic",gpsStarted,performance.now(),{failed:1});
      checks.push({label:"Prueba de ubicación precisa",status:"bad",detail:"No se obtuvo permiso de ubicación precisa. No se obtuvo ni guardó una posición."});
    }
    else if(locationDiagnostics?.native===true&&locationDiagnostics.gpsProviderEnabled!==true) {
      performanceMonitor.record("gps.manual.diagnostic",gpsStarted,performance.now(),{failed:1,errorCode:"GPS_PROVIDER_DISABLED"});
      checks.push({label:"Prueba de ubicación precisa",status:"bad",detail:"El proveedor GPS/GNSS del dispositivo está desactivado. Activá la ubicación GPS en Android; no se usará la ubicación aproximada de red."});
    }
    else if(locationDiagnostics?.native===true&&locationDiagnostics.hasGpsHardware!==true) {
      performanceMonitor.record("gps.manual.diagnostic",gpsStarted,performance.now(),{failed:1,errorCode:"GPS_HARDWARE_UNAVAILABLE"});
      checks.push({label:"Prueba de ubicación precisa",status:"bad",detail:"El dispositivo no informa hardware GPS. No se usará una ubicación aproximada como sustituto."});
    }
    else {
      const acquisition=await acquireBestGpsFix({targetAccuracyMeters:25,attempts:1,attemptTimeoutMs:60_000,enableLocationFallback:true,maxFixAgeMs:5_000});
      const position=acquisition.position;
      const accuracy=Number(position?.coords?.accuracy);
      const ageMs=Math.max(0,Date.now()-Number(position?.timestamp||Date.now()));
      const elapsedMs=Math.max(0,performance.now()-gpsStarted);
      if(!Number.isFinite(accuracy)||accuracy<=0) {
        performanceMonitor.record("gps.manual.diagnostic",gpsStarted,performance.now(),{failed:1,ageMs});
        checks.push({label:"Prueba de ubicación precisa",status:"warn",detail:"El proveedor no informó una precisión válida."});
      }
      else {
        performanceMonitor.record("gps.manual.diagnostic",gpsStarted,performance.now(),{accuracyMeters:accuracy,ageMs,provider:position.provider||"browser",failed:0,sampleCount:acquisition.sampleCount,attemptCount:acquisition.attemptCount,targetAccuracyReached:acquisition.targetAccuracyReached?1:0,lastErrorCode:Number(String(acquisition.lastError?.code||"").match(/(\d{4})$/)?.[1])||0});
        const quality=accuracy<=25?"Alta":accuracy<=75?"Media":accuracy<=150?"Baja":"Inaceptable";
        const providerNote=acquisition.lastError?" · último error del proveedor "+(acquisition.lastError.code||acquisition.lastError.name||"")+(acquisition.lastError.message?": "+acquisition.lastError.message:""):"";
        checks.push({label:"Prueba de ubicación precisa",status:accuracy<=25?"good":accuracy<=150?"warn":"bad",detail:"Mejor precisión obtenida ±"+Math.round(accuracy)+" m ("+quality+") · "+acquisition.sampleCount+" muestras ("+acquisition.freshSampleCount+" recientes, "+acquisition.staleSampleCount+" descartadas por antigüedad) en "+acquisition.attemptCount+" intentos · "+(acquisition.targetAccuracyReached?"objetivo ≤25 m alcanzado":"no se alcanzó el objetivo ≤25 m")+" · "+Math.round(elapsedMs)+" ms · antigüedad "+Math.round(ageMs)+" ms · proveedor "+(position.provider||"navegador")+providerNote+". Coordenadas no guardadas."});
      }
    }
  } catch(error) {
    const elapsedMs=Math.max(0,performance.now()-gpsStarted);
    const rawCode=String(error?.code||String(error?.message||"").split(":")[0]||"");
    const nativeCodeMatch=rawCode.match(/^OS-PLUG-GLOC-(\d{4})$/);
    const isNativePluginError=!!nativeCodeMatch;
    const normalizedCode=nativeCodeMatch?Number(nativeCodeMatch[1]):Number(rawCode)||0;
    let gnssDiagnostics=null;
    try { gnssDiagnostics=await getLocationDiagnostics(); } catch {}
    const satellitesInView=Number(gnssDiagnostics?.satellitesInView);
    const satellitesUsed=Number(gnssDiagnostics?.satellitesUsedInFix);
    const satelliteDetail=Number.isFinite(satellitesInView)&&satellitesInView>=0?" · satélites GNSS: "+(Number.isFinite(satellitesUsed)&&satellitesUsed>=0?satellitesUsed:"?")+"/"+satellitesInView:" · estado satelital no disponible";
    performanceMonitor.record("gps.manual.diagnostic",gpsStarted,performance.now(),{failed:1,errorCode:normalizedCode,errorCodeLabel:rawCode,attemptCount:Number(error?.attemptCount)||0,sampleCount:Number(error?.sampleCount)||0,satellitesInView:Number.isFinite(satellitesInView)?satellitesInView:-1,satellitesUsedInFix:Number.isFinite(satellitesUsed)?satellitesUsed:-1});
    const permissionDenied=(isNativePluginError&&normalizedCode===3)||Number(error?.code)===1;
    const servicesDisabled=isNativePluginError&&(normalizedCode===7||normalizedCode===17);
    const timedOut=(isNativePluginError&&normalizedCode===10)||Number(error?.code)===3;
    const errorLabel=permissionDenied?"permiso denegado":servicesDisabled?"servicio de ubicación desactivado":timedOut?"tiempo de espera agotado":rawCode==="GPS_PROVIDER_DISABLED"?"proveedor GPS desactivado":rawCode==="GPS_HARDWARE_UNAVAILABLE"?"hardware GPS no disponible":rawCode==="GPS_FIX_TIMEOUT"?"sin posición dentro del tiempo límite":String(error?.name||"Error");
    checks.push({label:"Prueba de ubicación precisa",status:"bad",detail:"No se obtuvo posición en "+Math.round(elapsedMs)+" ms · "+errorLabel+" · "+(Number(error?.attemptCount)||0)+" intentos · "+(Number(error?.sampleCount)||0)+" muestras · "+(Number(error?.staleSampleCount)||0)+" descartadas por antigüedad · código "+(rawCode||"sin código")+satelliteDetail+(gnssDiagnostics?.trackingServiceActive?" · servicio GNSS en primer plano activo":"")});
  }
  try {
    const latestNative = await getLocationDiagnostics();
    if (latestNative?.native === true) {
      locationDiagnostics = latestNative;
      const gpsReady = latestNative.hasGpsHardware === true && latestNative.gpsProviderEnabled === true && latestNative.finePermission === true;
      const satelliteCount = Number(latestNative.satellitesUsedInFix), satelliteView = Number(latestNative.satellitesInView);
      const satelliteDetail = Number.isFinite(satelliteView) && satelliteView >= 0
        ? " · satélites GNSS usados/vistos: " + (Number.isFinite(satelliteCount) && satelliteCount >= 0 ? satelliteCount : "?") + "/" + satelliteView
        : " · satélites GNSS: aún sin telemetría";
      const lastFixAccuracy = Number(latestNative.lastFixAccuracyMeters);
      const lastFixAge = Number(latestNative.lastFixAgeMs);
      const lastFixProvider = String(latestNative.lastFixProvider || "desconocido");
      const lastFixDetail = Number.isFinite(lastFixAccuracy) && lastFixAccuracy > 0
        ? " · última posición almacenada ±" + Math.round(lastFixAccuracy) + " m (" + lastFixProvider + ", " + (Number.isFinite(lastFixAge) ? Math.round(lastFixAge / 1000) + " s" : "antigüedad desconocida") + ")"
        : " · sin posición almacenada";
      const serviceDetail = " · servicio en primer plano: " + (latestNative.trackingServiceActive ? "activo" : "inactivo")
        + " · watches nativos: " + Number(latestNative.activeWatchCount || 0)
        + " · callbacks GPS: " + Number(latestNative.watchCallbackCount || 0)
        + " · último callback hace " + (Number(latestNative.lastWatchCallbackAgeMs) >= 0 ? Math.round(Number(latestNative.lastWatchCallbackAgeMs)) + " ms" : "sin dato")
        + " · error de servicio: " + String(latestNative.trackingServiceLastError || latestNative.lastWatchError || "ninguno");
      const providerDetail = "GNSS: " + (latestNative.hasGpsHardware ? "hardware presente" : "hardware no detectado")
        + " · proveedor GPS: " + (latestNative.gpsProviderEnabled ? "activado" : "desactivado")
        + " · permiso preciso: " + (latestNative.finePermission ? "concedido" : "no concedido")
        + " · proveedor de red: " + (latestNative.networkProviderEnabled ? "disponible" : "no disponible")
        + satelliteDetail + lastFixDetail + serviceDetail;
      const providerCheck = checks.find(item => item.label === "Proveedor GPS GNSS del dispositivo");
      if (providerCheck) {
        providerCheck.status = !gpsReady ? "bad" : (Number.isFinite(satelliteCount) && satelliteCount > 0 ? "good" : "warn");
        providerCheck.detail = providerDetail;
      }
      const activeWatchCount = Number(latestNative.activeWatchCount || 0);
      const callbackCount = Number(latestNative.watchCallbackCount || 0);
      const callbackAge = Number(latestNative.lastWatchCallbackAgeMs);
      const trackingStatus = activeWatchCount === 0 ? "neutral"
        : !latestNative.trackingServiceActive ? "bad"
        : callbackCount === 0 || !Number.isFinite(callbackAge) || callbackAge > 30000 ? "warn" : "good";
      checks.push({
        label: "Seguimiento continuo GPS nativo",
        status: trackingStatus,
        detail: "Servicio " + (latestNative.trackingServiceActive ? "activo" : "inactivo")
          + " · watches " + activeWatchCount
          + " · callbacks recibidos " + callbackCount
          + " · último callback " + (Number.isFinite(callbackAge) && callbackAge >= 0 ? Math.round(callbackAge) + " ms" : "sin dato")
          + " · inicios correctos " + Number(latestNative.watchStartCount || 0)
          + " · errores de inicio " + Number(latestNative.watchStartErrorCount || 0)
          + " · " + String(latestNative.trackingServiceLastError || latestNative.lastWatchError || "sin error nativo")
      });
    }
  } catch {}
  const mapReady=!!win.DanteMap;
  const mapBackend=String(win.DANTE_MAP_ENGINE_LAST_USED||win.DanteMap?.backendPreference||"desconocido");
  const mapTokenConfigured=win.DanteMap?.tokenConfigured===true;
  checks.push({label:"Motor cartográfico",status:mapReady?"good":"warn",detail:mapReady?"Motor: "+mapBackend+" · token Mapbox: "+(mapTokenConfigured?"configurado":"no configurado")+".":"Todavía no se cargó; se inicializa cuando una función necesita el mapa."});
  const firebase=reports.firebase?.data?.realtimeDatabase?.connected;
  checks.push({label:"Firebase RTDB",status:firebase===true?"good":firebase===false?"bad":"warn",detail:firebase===true?"Conexión confirmada en el último informe.":firebase===false?"El último informe indica desconexión.":"No hay dato suficiente en el informe actual."});
  const pending=Number(reports.firebase?.data?.diagnosticsSync?.pendingEvents)||0;
  const syncStatus=String(reports.firebase?.data?.diagnosticsSync?.status||"unknown");
  const syncError=String(reports.firebase?.data?.diagnosticsSync?.lastError||"");
  const syncFailure=/^http_[45]\d\d$/.test(syncStatus);
  const queueWarn=pending>=20||(pending>0&&syncStatus!=="ok");
  checks.push({label:"Cola de diagnósticos",status:syncFailure?"bad":queueWarn?"warn":"good",detail:pending>0?pending+" eventos pendientes · última sincronización: "+syncStatus+(syncError?" · "+syncError.slice(0,120):"")+".":"No hay eventos pendientes informados."});
  return checks;
}
export function renderChecks(content,checks) {
  const panel=content.querySelector("[data-health-checks]");
  if(!panel)return;
  panel.replaceChildren();panel.hidden=false;
  for(const check of checks){
    const row=element(content.ownerDocument,"div","admin-health-check");
    const dot=element(content.ownerDocument,"span","admin-health-check-dot");dot.dataset.state=check.status;
    const copy=element(content.ownerDocument,"div","admin-health-check-copy");
    copy.append(element(content.ownerDocument,"strong","",check.label),element(content.ownerDocument,"small","",check.detail));
    row.append(dot,copy);panel.append(row);
  }
}
