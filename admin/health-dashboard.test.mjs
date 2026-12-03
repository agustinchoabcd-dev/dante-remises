import test from "node:test";
import assert from "node:assert/strict";
import { summarizeGpsMeasurements, summarizeHealthReports, buildHealthExport } from "./health-dashboard.mjs";

test("health summary ignores intentional local GPS inactivity but preserves actual errors",()=>{
  const reports={
    "fleet-gps":{status:"warn",summary:"GPS de este dispositivo: Inactivo en este dispositivo"},
    firebase:{status:"good",data:{diagnosticsSync:{pendingEvents:0}}},
    errors:{status:"bad",summary:"Error de red"}
  };
  assert.deepEqual(summarizeHealthReports(reports),{status:"bad",label:"Error",failures:1,warnings:0,pendingEvents:0,sections:3});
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
