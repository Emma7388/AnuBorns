/* Limita el ensayo de carga a una dirección local preparada explícitamente. */
export function validateLoadTestSettings({ target, isolation, users }) {
  const allowedTarget = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):54399$/;
  const allowedLevels = new Set([1, 10, 50, 100, 500, 1000]);
  const virtualUsers = Number(users || 1);
  if (!allowedTarget.test(String(target || '')) || isolation !== 'YES') {
    throw new Error('Usá exclusivamente localhost:54399 y confirmá ISOLATED_TEST_BACKEND=YES después de verificar la base aislada.');
  }
  if (!allowedLevels.has(virtualUsers)) {
    throw new Error('TEST_VUS debe ser 1, 10, 50, 100, 500 o 1000.');
  }
  return virtualUsers;
}
