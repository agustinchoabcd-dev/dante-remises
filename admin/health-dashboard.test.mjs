import test from "node:test";
import assert from "node:assert/strict";
import { summarizeGpsMeasurements, summarizeHealthReports, summarizeDiagnosticErrors, refreshDiagnosticReportData, buildHealthExport, setLatestLocalChecks, getLatestLocalChecks, acquireBestGpsFix } from "./health-dashboard.mjs";

test("health summary ignores intentional local GPS inactivity but preserves actual errors",()=>{
  const reports={
    "fleet-gps":{status:"warn",summary:"GPS de este dispositivo: Inactivo en este dispositivo"},
    firebase:{status:"good",data:{diagnosticsSync:{pendingEvents:0}}},
    errors:{status:"bad",summary:"Error de red"}
  };
  const summary=summarizeHealthReports(reports);
  assert.equal(summary.status,"bad");assert.equal(summary.failures,1);assert.equal(summary.warnings,0);
  assert.equal(summary.sectionFailures,1);assert.equal(summary.checkFailures,0);assert.equal(summary.countScope,"sections_and_checks");
});
test("health summary warns on pending telemetry without inventing a system outage",()=>{
  const summary=summarizeHealthReports({firebase:{status:"good",data:{diagnosticsSync:{pendingEvents:171}}}});
  assert.equal(summary.status,"warn");assert.equal(summary.pendingEvents,171);
});
test("GPS quality summarizes accuracy, stale fixes, rejected reasons and write latency",()=>{
  const records=[
    {type:"mark",name:"gps.fix.accepted",details:{accuracyMeters:8,ageMs:100}},
    {type:"mark",name:"gps.fix.accepted",details:{accuracyMeters:24,ageMs:200}},
    {type:"mark",name:"gps.fix.rejected",details:{reasonCode:1}},
    {type:"mark",name:"gps.fix.rejected",details:{reasonCode:2}},
    {type:"measure",name:"gps.location.write",durationMs:80},
    {type:"measure",name:"gps.location.write",durationMs:120},
    {type:"measure",name:"gps.fix.first",durationMs:2500}
  ];
  const result=summarizeGpsMeasurements(records);
  assert.equal(result.acceptedFixes,2);assert.equal(result.rejectedFixes,2);
  assert.equal(result.accuracyP50Meters,16);assert.equal(result.accuracyP95Meters,23.2);
  assert.equal(result.fixAgeP95Ms,195);assert.equal(result.writeP95Ms,118);
  assert.equal(result.firstFixP50Ms,2500);assert.deepEqual(result.rejectionReasons,{poorAccuracy:1,stale:1,implausibleJump:0,invalid:0});
});
test("full health export includes diagnostics but explicitly excludes precise location and personal content",()=>{
  const value=buildHealthExport({reports:{connectivity:{status:"good"}},performance:[],gpsQuality:{acceptedFixes:2},performanceRecords:[{name:"gps.fix.first"}],geocodingCache:{hits:3},runtimeInfo:{platform:"android"},checks:[],diagnostics:[{type:"gps.fix.accepted"}]});
  assert.match(value,/Dante Remises/);assert.match(value,/gpsQuality/);assert.match(value,/performanceRecords/);assert.match(value,/geocodingCache/);assert.match(value,/no incluye coordenadas/i);
  assert.doesNotMatch(value,/"(?:lat|lon|longitude)"\s*:/i);
});

test("full health export retains every available diagnostic and performance record",()=>{
  const diagnosticEvents=Array.from({length:140},(_,seq)=>({seq,type:"app.visibility"}));
  const performanceRecords=Array.from({length:125},(_,index)=>({type:"measure",name:"gps.fix.first",durationMs:index}));
  const report=JSON.parse(buildHealthExport({diagnostics:diagnosticEvents,performanceRecords}));
  assert.equal(report.recentDiagnosticEvents.length,140);
  assert.equal(report.performanceRecords.length,125);
});

test("manual GPS diagnostics remain visible and classified separately from tracking history",()=>{
  const records=[
    {type:"measure",name:"gps.manual.diagnostic",durationMs:243.7,details:{accuracyMeters:100,ageMs:116,failed:0}},
    ...Array.from({length:65},(_,i)=>({type:"mark",name:"gps.fix.accepted",details:{accuracyMeters:i===0?2:12,ageMs:25}})),
    ...Array.from({length:6},()=>({type:"mark",name:"gps.fix.rejected",details:{reasonCode:1}}))
  ];
  const result=summarizeGpsMeasurements(records,{watchActive:false,wantsOnline:false,status:"Inactivo en este dispositivo"});
  assert.equal(result.acceptedFixes,65);
  assert.equal(result.rejectedFixes,6);
  assert.equal(result.latestManualDiagnostic.accuracyMeters,100);
  assert.equal(result.latestManualDiagnostic.quality,"Baja");
  assert.equal(result.latestManualDiagnostic.status,"warn");
  const unusable=summarizeGpsMeasurements([{type:"measure",name:"gps.manual.diagnostic",durationMs:200,details:{accuracyMeters:151,failed:0}}]);
  assert.equal(unusable.latestManualDiagnostic.quality,"Inaceptable");
  assert.equal(unusable.latestManualDiagnostic.status,"bad");
  assert.equal(result.latestManualDiagnostic.ageMs,116);
  assert.deepEqual(result.trackingState,{watchActive:false,wantsOnline:false,status:"Inactivo en este dispositivo"});
});
test("failed manual GPS checks are retained instead of disappearing from the report",()=>{
  const result=summarizeGpsMeasurements([{type:"measure",name:"gps.manual.diagnostic",durationMs:200,details:{failed:1,errorCode:3}}]);
  assert.equal(result.manualDiagnosticCount,1);
  assert.equal(result.latestManualDiagnostic.status,"bad");
  assert.equal(result.latestManualDiagnostic.failed,true);
  assert.equal(result.latestManualDiagnostic.errorCode,3);
});
test("latest local checks survive report regeneration in the same app session",()=>{
  const checks=[{label:"Prueba GPS real",status:"bad",detail:"Precisión informada ±100 m (Baja)."}];
  setLatestLocalChecks(checks);
  assert.deepEqual(getLatestLocalChecks(),checks);
  const report=JSON.parse(buildHealthExport({reports:{},checks:getLatestLocalChecks()}));
  assert.deepEqual(report.checks,checks);
  setLatestLocalChecks([]);
});

test("diagnostic error summaries group repeated causes without losing counts",()=>{
  const events=[
    {type:"console.error",details:{errorType:"Error",errorCode:"PERMISSION_DENIED",errorMessage:"Permission denied",source:"firebase.mjs",line:42}},
    {type:"console.error",details:{errorType:"Error",errorCode:"PERMISSION_DENIED",errorMessage:"Permission denied",source:"firebase.mjs",line:42}},
    {type:"js.unhandled_rejection",details:{name:"TypeError",source:"driver.mjs",line:9}}
  ];
  const summary=summarizeDiagnosticErrors(events);
  assert.equal(summary.total,3);
  assert.equal(summary.groups.length,2);
  assert.equal(summary.groups[0].count,2);
  assert.equal(summary.groups[0].errorCode,"PERMISSION_DENIED");
});
test("report explicitly distinguishes checks not run from checks completed",()=>{
  const notRun=JSON.parse(buildHealthExport({}));
  assert.equal(notRun.checksStatus,"not_run");
  setLatestLocalChecks([{label:"Prueba GPS real",status:"good",detail:"±10 m"}]);
  const done=JSON.parse(buildHealthExport({checks:getLatestLocalChecks()}));
  assert.equal(done.checksStatus,"completed");
  assert.ok(done.checksCapturedAt);
  setLatestLocalChecks([]);
});

test("diagnostic window reports retained capacity and sequence bounds",()=>{
 const events=[{seq:825},{seq:1324}];
 const report=JSON.parse(buildHealthExport({diagnostics:events}));
 assert.deepEqual(report.diagnosticWindow,{retainedEvents:2,capacity:500,firstSequence:825,lastSequence:1324});
});

test("health summary counts section states, not raw console log entries",()=>{
  const summary=summarizeHealthReports({errors:{status:"warn",data:{retainedErrorAndWarningEvents:418}}});
  assert.equal(summary.failures,0);
  assert.equal(summary.warnings,1);
  assert.equal(summary.countScope,"sections_and_checks");
});

test("manual GPS acquisition retries independent precise fixes and stops at 25 metres",async()=>{
 let attempts=0,options=[];
 const result=await acquireBestGpsFix({
  getCurrentPositionImpl:(success,error,nextOptions)=>{
   attempts++;options.push(nextOptions);
   success({timestamp:1000+attempts,coords:{accuracy:attempts===1?180:15}});
  },
  attempts:3,attemptTimeoutMs:1000,nowImpl:()=>1000
 });
 assert.equal(attempts,2);
 assert.equal(result.position.coords.accuracy,15);
 assert.equal(result.sampleCount,2);
 assert.equal(result.attemptCount,2);
 assert.equal(result.targetAccuracyReached,true);
 assert.equal(options[0].enableHighAccuracy,true);
 assert.equal(options[0].enableLocationFallback,true);
});

test("GPS summary includes the number of samples and whether the precision target was reached",()=>{
 const result=summarizeGpsMeasurements([{type:"measure",name:"gps.manual.diagnostic",durationMs:5200,details:{accuracyMeters:15,ageMs:20,failed:0,sampleCount:4,targetAccuracyReached:1}}]);
 assert.equal(result.latestManualDiagnostic.sampleCount,4);
 assert.equal(result.latestManualDiagnostic.targetAccuracyReached,true);
});

test("refreshing a health export synchronizes the diagnostic queue and error window",()=>{
 const report={checks:[{label:"Cola de diagnósticos",status:"warn",detail:"stale"}],sections:{
  firebase:{data:{diagnosticsSync:{pendingEvents:1,status:"ok"}}},
  errors:{status:"warn",summary:"stale",data:{retainedErrorAndWarningEvents:333,eventWindow:{retainedEvents:500,capacity:500,firstSequence:1,lastSequence:500},diagnosticQueue:{pending:23,status:"ok",lastError:""}}}
 }};
 const events=[{seq:901,at:1000,type:"console.error",details:{errorType:"Error",source:"mapbox-gl.js",line:42,column:70933}}];
 refreshDiagnosticReportData(report,{events,capacity:500,pendingCount:1,syncStatus:"ok"});
 assert.equal(report.sections.errors.data.diagnosticQueue.pending,1);
 assert.equal(report.sections.firebase.data.diagnosticsSync.pendingEvents,1);
 assert.equal(report.sections.errors.data.retainedErrorAndWarningEvents,1);
 assert.equal(report.sections.errors.data.eventWindow.firstSequence,901);
 assert.equal(report.sections.errors.data.eventWindow.lastSequence,901);
 assert.equal(report.diagnosticErrors.total,1);
 assert.equal(report.recentDiagnosticEvents.length,1);
 assert.equal(report.checks[0].status,"good");
 assert.match(report.checks[0].detail,/1 eventos pendientes/);
});

test("global health summary includes failed local checks and ignores one event after successful sync",()=>{
 const reports={firebase:{status:"good",data:{diagnosticsSync:{pendingEvents:1,status:"ok"}}}};
 const summary=summarizeHealthReports(reports,[{label:"Prueba GPS real",status:"bad",detail:"±200 m"}]);
 assert.equal(summary.status,"bad");
 assert.equal(summary.failures,1);
 assert.equal(summary.checkFailures,1);
 assert.equal(summary.pendingWarning,false);
});
test("global health summary does not warn for intentional inactivity or registered notifications",()=>{
 const reports={
  "fleet-gps":{status:"warn",summary:"GPS de este dispositivo: Inactivo en este dispositivo"},
  notifications:{status:"good"},
  performance:{status:"good"},
  firebase:{status:"good",data:{diagnosticsSync:{pendingEvents:1,status:"ok"}}}
 };
 const summary=summarizeHealthReports(reports,[]);
 assert.equal(summary.status,"good");
 assert.equal(summary.warnings,0);
 assert.equal(summary.pendingWarning,false);
});
test("manual GPS acquisition keeps the best poor fix but reports the failed precision target",async()=>{
 let attempts=0;
 const result=await acquireBestGpsFix({
  getCurrentPositionImpl:(success)=>{attempts++;success({timestamp:2000+attempts,coords:{accuracy:attempts===1?220:150}})},
  attempts:3,attemptTimeoutMs:1000,nowImpl:()=>2000
 });
 assert.equal(result.sampleCount,3);
 assert.equal(result.attemptCount,3);
 assert.equal(result.position.coords.accuracy,150);
 assert.equal(result.targetAccuracyReached,false);
});

test("manual GPS acquisition discards stale cached fixes and uses Android fallback",async()=>{
 let calls=0;
 const result=await acquireBestGpsFix({
  getCurrentPositionImpl:(success,error,options)=>{
   calls++;
   assert.equal(options.enableLocationFallback,true);
   success({timestamp:calls===1?1_000:19_500,coords:{accuracy:calls===1?5:18}});
  },
  attempts:2,attemptTimeoutMs:1000,maxFixAgeMs:10_000,nowImpl:()=>20_000
 });
 assert.equal(calls,2);
 assert.equal(result.position.coords.accuracy,18);
 assert.equal(result.sampleCount,2);
 assert.equal(result.freshSampleCount,1);
 assert.equal(result.staleSampleCount,1);
 assert.equal(result.targetAccuracyReached,true);
});

test("manual GPS acquisition fails explicitly when the provider returns only stale positions",async()=>{
 await assert.rejects(
  acquireBestGpsFix({
   getCurrentPositionImpl:success=>success({timestamp:1_000,coords:{accuracy:5}}),
   attempts:2,attemptTimeoutMs:1000,maxFixAgeMs:10_000,nowImpl:()=>20_000
  }),
  error=>error.code==="STALE_POSITION"&&error.staleSampleCount===2&&error.sampleCount===2
 );
});

test("manual location acquisition accepts a fresh fused fix only when its reported accuracy is precise",async()=>{
 const result=await acquireBestGpsFix({
  getCurrentPositionImpl:success=>success({provider:"fused",timestamp:10_000,coords:{accuracy:8}}),
  attempts:1,attemptTimeoutMs:1000,nowImpl:()=>10_000
 });
 assert.equal(result.position.provider,"fused");
 assert.equal(result.targetAccuracyReached,true);
 assert.equal(result.position.coords.accuracy,8);
 const approximate=await acquireBestGpsFix({
  getCurrentPositionImpl:success=>success({provider:"network",timestamp:10_000,coords:{accuracy:180}}),
  attempts:1,attemptTimeoutMs:1000,nowImpl:()=>10_000
 });
 assert.equal(approximate.targetAccuracyReached,false);
 assert.equal(approximate.position.coords.accuracy,180);
});

test("manual GPS acquisition preserves native GNSS timeout codes for Salud Operativa",async()=>{
 await assert.rejects(
  acquireBestGpsFix({
   getCurrentPositionImpl:(success,error)=>error({message:"GPS_FIX_TIMEOUT: el proveedor GNSS no obtuvo una posición."}),
   attempts:1,attemptTimeoutMs:1000,nowImpl:()=>10_000
  }),
  error=>error.code==="GPS_FIX_TIMEOUT"&&error.message.includes("posición")
 );
});

test("manual GPS summary preserves the native provider reported by the performance monitor",()=>{
 const result=summarizeGpsMeasurements([{type:"measure",name:"gps.manual.diagnostic",durationMs:23249,details:{accuracyMeters:3.1,ageMs:0,provider:"gps",failed:0,sampleCount:1,targetAccuracyReached:1}}]);
 assert.equal(result.latestManualDiagnostic.provider,"gps");
 assert.equal(result.latestManualDiagnostic.accuracyMeters,3.1);
});
test("HTTP 4xx diagnostics ingestion errors are failures, not ordinary pending warnings",()=>{
 const reports={firebase:{status:"good",data:{diagnosticsSync:{pendingEvents:288,status:"http_400",lastError:"HTTP 400: Invalid diagnostic event"}}}};
 const summary=summarizeHealthReports(reports);
 assert.equal(summary.status,"bad");
 assert.equal(summary.failures,1);
 assert.equal(summary.pendingWarning,false);
});
test("refreshing the diagnostic queue marks HTTP 4xx responses as failed",()=>{
 const report={checks:[{label:"Cola de diagnósticos",status:"warn",detail:"stale"}],sections:{firebase:{data:{diagnosticsSync:{pendingEvents:0,status:"ok"}}}}};
 refreshDiagnosticReportData(report,{events:[],capacity:500,pendingCount:288,syncStatus:"http_400",syncError:"HTTP 400: Invalid diagnostic event"});
 assert.equal(report.checks[0].status,"bad");
 assert.match(report.checks[0].detail,/Invalid diagnostic event/);
});
