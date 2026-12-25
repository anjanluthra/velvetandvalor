/** Orders placed by the Velvet & Valor team are tests, not customers. */
function isTeam({ email, name }) {
  return /@(velvet-valor|joinindexed)\.com$/i.test(String(email || '')) || /\bluthra\b/i.test(`${name || ''} ${email || ''}`.replace(/[._@+]/g, ' '));
}

module.exports = { isTeam };
