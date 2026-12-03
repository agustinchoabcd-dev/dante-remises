import { performanceMonitor } from "../perf-monitor.mjs";
import { diagnostics } from "../diagnostics-monitor.mjs";
import { getCurrentPosition, isGeolocationAvailable, requestPreciseLocationPermission } from "../native-bridge.js";

const STATUS_LABELS = Object.freeze({good:"Correcto",warn:"Revisar",bad:"Error"});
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
function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a,b)=>a-b);
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position), upper = Math.ceil(position);
  const value = sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
  return Number(value.toFixed(1));
}
export function summarizeGpsMeasurements(records = []) {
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
  return {
    acceptedFixes:accepted.length,rejectedFixes:rejected.length,
    accuracyP50Meters:percentile(accuracy,.5),accuracyP95Meters:percentile(accuracy,.95),
    fixAgeP95Ms:percentile(ages,.95),writeP95Ms:percentile(writes.map(item=>item.durationMs),.95),
    firstFixP50Ms:percentile(firstFix.map(item=>item.durationMs),.5),rejectionReasons:reasons
  };
}
export function summarizeHealthReports(reports = {}) {
  const entries=Object.entries(reports);
  const failures=entries.filter(([,report])=>report.status==="bad");
  const warnings=entries.filter(([id,report])=>report.status==="warn"&&!(id==="fleet-gps"&&/inactivo en este dispositivo/i.test(report.summary||"")));
  const pending=Number(reports.firebase?.data?.diagnosticsSync?.pendingEvents)||0;
  const status=failures.length?"bad":warnings.length||pending>0?"warn":"good";
  return {status,label:STATUS_LABELS[status],failures:failures.length,warnings:warnings.length,pendingEvents:pending,sections:entries.length};
}
export function buildHealthExport({reports={},performance=[],performanceRecords=[],gpsQuality={},checks=[],diagnostics=[],diagnosticsSession={},geocodingCache=null,runtimeInfo={}}={}) {
  return JSON.stringify({
    application:"Dante Remises",capturedAt:new Date().toISOString(),
    scope:"Diagnóstico técnico de esta sesión. Incluye todos los registros técnicos disponibles en memoria; no incluye coordenadas, mensajes, documentos ni credenciales.",
    summary:summarizeHealthReports(reports),sections:reports,
    performance,performanceRecords,gpsQuality,geocodingCache,runtimeInfo,checks,diagnosticsSession,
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
  const summary=summarizeHealthReports(reports);
  const dashboard=element(doc,"section","admin-health-dashboard");
  dashboard.dataset.healthDashboard="true";
  const hero=element(doc,"div","admin-health-hero");
  const copy=element(doc,"div","admin-health-hero-copy");
  copy.append(element(doc,"span","admin-health-kicker","CENTRO DE DIAGNÓSTICO"));
  copy.append(element(doc,"h3","",summary.status==="bad"?"El sistema necesita atención":summary.status==="warn"?"Hay aspectos para revisar":"Estado operativo correcto"));
  copy.append(element(doc,"p","",summary.failures+" errores · "+summary.warnings+" advertencias · "+summary.pendingEvents+" eventos pendientes"));
  const state=element(doc,"span","admin-health-overall-status",summary.label);
  state.dataset.state=summary.status;
  hero.append(copy,state);
  dashboard.append(hero);
  const metrics=element(doc,"div","admin-health-metrics");
  const perf=performanceMonitor;
  const gps=summarizeGpsMeasurements(perf.records);
  const perfSummary=perf.summary();
  const mapLoad=perfSummary.find(item=>item.name==="map.runtime.load");
  const geocodingCache=globalThis.window?.DanteGeocoding?.cacheStats||null;
  const recentErrors=diagnosticEventsCount(diagnostics.snapshot());
  const metricState=(kind,value)=> {
    if(kind==="pending") return value>0?"warn":"good";
    if(kind==="rejected") return value>0?"warn":"good";
    if(kind==="accuracy") return value===null?"neutral":value>75?"bad":value>25?"warn":"good";
    if(kind==="firstFix") return value===null?"neutral":value>20000?"bad":value>10000?"warn":"good";
    if(kind==="mapLoad") return value===null?"neutral":value>6000?"bad":value>3000?"warn":"good";
    if(kind==="errors") return value>0?"bad":"good";
    return value===null?"neutral":"good";
  };
  const metricsData=[
    ["Apartados",summary.sections,"neutral"],
    ["Eventos pendientes",summary.pendingEvents,metricState("pending",summary.pendingEvents)],
    ["Errores de esta sesión",recentErrors,metricState("errors",recentErrors)],
    ["GPS aceptados",gps.acceptedFixes,metricState("count",gps.acceptedFixes)],
    ["GPS descartados",gps.rejectedFixes,metricState("rejected",gps.rejectedFixes)],
    ["Precisión GPS p95",gps.accuracyP95Meters===null?"Sin muestras":"±"+gps.accuracyP95Meters+" m",metricState("accuracy",gps.accuracyP95Meters)],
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
  fullReport.value=buildHealthExport({reports,performance:perfSummary,performanceRecords:perf.records,gpsQuality:gps,geocodingCache,runtimeInfo,diagnostics:diagnosticEvents,diagnosticsSession});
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
  try {
    const permitted=await requestPreciseLocationPermission();
    checks.push({label:"Permiso nativo de ubicación precisa",status:permitted?"good":"warn",detail:permitted?"Capacitor confirmó el permiso de ubicación precisa.":"Capacitor no confirmó el permiso de ubicación precisa."});
    if(!permitted) checks.push({label:"Prueba GPS real",status:"warn",detail:"No se obtuvo permiso de ubicación precisa. No se obtuvo ni guardó una posición."});
    else {
      const position=await new Promise((resolve,reject)=>getCurrentPosition(resolve,reject,{enableHighAccuracy:true,maximumAge:0,timeout:20000}));
      const accuracy=Number(position?.coords?.accuracy);
      const ageMs=Math.max(0,Date.now()-Number(position?.timestamp||Date.now()));
      const elapsedMs=Math.max(0,performance.now()-gpsStarted);
      if(!Number.isFinite(accuracy)||accuracy<=0) checks.push({label:"Prueba GPS real",status:"warn",detail:"El proveedor no informó una precisión válida."});
      else {
        performanceMonitor.record("gps.manual.diagnostic",gpsStarted,performance.now(),{accuracyMeters:accuracy,ageMs});
        const quality=accuracy<=25?"Alta":accuracy<=75?"Media":"Baja";
        checks.push({label:"Prueba GPS real",status:accuracy<=25?"good":accuracy<=75?"warn":"bad",detail:"Precisión informada ±"+Math.round(accuracy)+" m ("+quality+") · respuesta "+Math.round(elapsedMs)+" ms · antigüedad "+Math.round(ageMs)+" ms. Coordenadas no guardadas."});
      }
    }
  } catch(error) {
    const elapsedMs=Math.max(0,performance.now()-gpsStarted);
    checks.push({label:"Prueba GPS real",status:"bad",detail:"No se obtuvo posición en "+Math.round(elapsedMs)+" ms · "+String(error?.message||error).slice(0,100)});
  }
  const mapReady=!!win.DanteMap;
  checks.push({label:"Motor cartográfico",status:mapReady?"good":"warn",detail:mapReady?"El motor de mapas ya está cargado.":"Todavía no se cargó; se inicializa cuando una función necesita el mapa."});
  const firebase=reports.firebase?.data?.realtimeDatabase?.connected;
  checks.push({label:"Firebase RTDB",status:firebase===true?"good":firebase===false?"bad":"warn",detail:firebase===true?"Conexión confirmada en el último informe.":firebase===false?"El último informe indica desconexión.":"No hay dato suficiente en el informe actual."});
  const pending=Number(reports.firebase?.data?.diagnosticsSync?.pendingEvents)||0;
  checks.push({label:"Cola de diagnósticos",status:pending>0?"warn":"good",detail:pending>0?pending+" eventos pendientes de sincronización.":"No hay eventos pendientes informados."});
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
