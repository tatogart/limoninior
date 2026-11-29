// Legacy data validation only; no public dashboard UI.
// Shared schema only: availability and loaders belong to server/client adapters.
// This registry deliberately does not claim that a loader or UI has been implemented.
export const WIDGETS = Object.freeze(Object.fromEntries([
  ['messages', 'Messages', 'chat', 'messages'],
  ['pulse', 'Pulse', 'bell', 'pulse'],
  ['cloud', 'Cloud', 'file', 'cloud'],
  ['rooms', 'Rooms', 'phone', 'rooms'],
  ['spaces', 'Spaces', 'folder', 'spaces'],
  ['miniapps', 'Mini Apps', 'community', 'miniapps'],
  ['account', 'Account', 'user', 'account'],
  ['notes', 'Notes', 'edit', 'notes'],
  ['updates', 'Updates', 'info', 'updates'],
].map(([id, title, icon, capability]) => [id, Object.freeze({
  id, title, description: `hub.widget.${id}.description`, icon, capability,
  minSize: Object.freeze({ width: 1, height: 1 }),
  maxSize: Object.freeze({ width: 3, height: 3 }),
  settings: Object.freeze(id === 'messages' ? ['mode', 'limit'] : id === 'notes' ? ['chatId'] : []),
  states: Object.freeze(['loading', 'ready', 'empty', 'error', 'unavailable']),
})])));

export function defaultLayout() {
  return { widgets: ['messages', 'account', 'notes', 'updates'].map(type => ({
    id: `default-${type}`, type, width: type === 'messages' ? 2 : 1, height: 1, settings: {},
  })) };
}
