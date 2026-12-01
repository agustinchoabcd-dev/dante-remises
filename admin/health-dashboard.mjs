import { performanceMonitor } from "../perf-monitor.mjs";
import { diagnostics } from "../diagnostics-monitor.mjs";
import { isGeolocationAvailable } from "../native-bridge.js";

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
export function buildHealthExport({reports={},performance=[],gpsQuality={},checks=[],diagnostics=[]}={}) {
  return JSON.stringify({
    application:"Dante Remises",capturedAt:new Date().toISOString(),
    scope:"Diagnóstico técnico de esta sesión. No incluye coordenadas, mensajes, documentos ni credenciales.",
    summary:summarizeHealthReports(reports),sections:reports,
    performance,gpsQuality,checks,
    recentDiagnosticEvents:diagnostics.slice(-80)
  },null,2);
}
function makeAction(doc,label,action,icon) {
  const button=element(doc,"button","admin-health-action",label);
  button.type="button";button.dataset.healthAction=action;
  if(icon)button.dataset.icon=icon;
  return button;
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
  const metricsData=[
    ["Apartados",summary.sections],
    ["Eventos pendientes",summary.pendingEvents],
    ["GPS aceptados",gps.acceptedFixes],
    ["Precisión GPS p95",gps.accuracyP95Meters===null?"Sin muestras":"±"+gps.accuracyP95Meters+" m"]
  ];
  for(const [label,value] of metricsData){const card=element(doc,"div","admin-health-metric");card.append(element(doc,"span","",label),element(doc,"strong","",value));metrics.append(card);}
  dashboard.append(metrics);
  const toolbar=element(doc,"div","admin-health-toolbar");
  toolbar.append(makeAction(doc,"Ejecutar comprobaciones","checks","activity"),makeAction(doc,"Reintentar sincronización","sync","refresh-cw"),makeAction(doc,"Copiar informe completo","copy-all","copy"));
  dashboard.append(toolbar);
  const feedback=element(doc,"p","admin-health-feedback","Las comprobaciones son locales y de solo lectura; el reintento solo envía la cola de diagnósticos ya existente.");
  feedback.dataset.healthFeedback="true";dashboard.append(feedback);
  const checksPanel=element(doc,"div","admin-health-check-results");checksPanel.dataset.healthChecks="true";checksPanel.hidden=true;dashboard.append(checksPanel);
  const fullReport=element(doc,"textarea","admin-health-full-report");fullReport.dataset.healthFullReport="true";fullReport.readOnly=true;fullReport.hidden=true;
  fullReport.value=buildHealthExport({reports,performance:perf.summary(),gpsQuality:gps,diagnostics:diagnostics.snapshot()});
  dashboard.append(fullReport);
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
  checks.push({label:"Permiso de ubicación",status:permission==="denied"?"bad":permission==="granted"?"good":"warn",detail:"Estado informado por Android/WebView: "+permission+". Esta consulta no solicita permisos."});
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
