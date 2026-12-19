export async function mount(context = {}) {
  if (!context.root?.replaceChildren) throw new TypeError("Identity verification section requires a root");
  const api = await context.getIdentityVerificationApi?.();
  if (!api) throw new Error("No se pudo preparar el servicio de verificación.");
  const { mountIdentityVerificationPanel } = await import("../../identity-verification-panel.mjs");
  if (context.isCurrent && !context.isCurrent()) return () => {};
  return mountIdentityVerificationPanel({ root: context.root, api });
}
