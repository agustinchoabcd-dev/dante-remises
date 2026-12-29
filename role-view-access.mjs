const ROLE_VIEWS = Object.freeze({
  passenger: Object.freeze(["pasajero", "passengerOnboarding", "chat", "configuracion", "verificacionCuenta"]),
  driver: Object.freeze(["inicio", "chofer", "chat", "configuracion"]),
  operator: Object.freeze(["central", "chat", "configuracion"]),
  admin: Object.freeze(["central", "inicio", "chofer", "chat", "configuracion"])
});
const ROLE_VIEW_IDS = Object.freeze(["pasajero", "inicio", "chofer", "central", "chat", "configuracion", "passengerOnboarding", "verificacionCuenta"]);

function setHidden(element, hidden) {
  if (!element?.classList) return false;
  element.classList.toggle("hidden", hidden);
  return true;
}
export function canAccessRoleView(role, view) {
  return ROLE_VIEWS[role]?.includes(view) === true;
}
export function canShowRoleTab(role, view) {
  if (!canAccessRoleView(role, view)) return false;
  // El administrador usa su propio índice de Central; los demás espacios se eligen desde allí.
  // Su navegación superior no debe mezclarse con la de los roles operativos.
  return role !== "admin";
}
export function hideRoleViews(documentRef) {
  if (!documentRef?.getElementById || !documentRef?.querySelectorAll) throw new TypeError("A document reference is required");
  for (const id of ROLE_VIEW_IDS) setHidden(documentRef.getElementById(id), true);
  for (const tab of documentRef.querySelectorAll(".tab")) {
    setHidden(tab, true);
    tab.classList.remove("active");
  }
}
export function applyRoleView(documentRef, role, view) {
  if (!canAccessRoleView(role, view)) return false;
  if (!documentRef?.getElementById || !documentRef?.querySelectorAll) throw new TypeError("A document reference is required");
  if (!documentRef.getElementById(view)?.classList) return false;
  for (const id of ROLE_VIEW_IDS) setHidden(documentRef.getElementById(id), id !== view);
  for (const tab of documentRef.querySelectorAll(".tab")) {
    const tabView = tab.dataset?.view;
    setHidden(tab, !canShowRoleTab(role, tabView));
    tab.classList.toggle("active", tabView === view);
  }
  return true;
}
