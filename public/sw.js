self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SHOW_NOTIFICATION' && data.title) {
    const payload = data.options || {};
    event.waitUntil(
      self.registration.showNotification(String(data.title), payload)
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const notifData = event.notification.data || {};
  const taskId = typeof notifData.taskId === 'string' ? notifData.taskId : '';
  const type = notifData.type === 'start' ? 'start' : 'end';
  const dateKey = typeof notifData.dateKey === 'string' ? notifData.dateKey : '';
  const actionId =
    event.action === 'YES' ? 'YES' : event.action === 'NO' ? 'NO' : 'tap';

  const params = new URLSearchParams();
  if (taskId) {
    params.set('notifAction', actionId);
    params.set('taskId', taskId);
    params.set('notifType', type);
    if (dateKey) params.set('dateKey', dateKey);
  }
  const targetUrl = params.toString() ? `/?${params.toString()}` : '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (windowClients) => {
        for (const client of windowClients) {
          if ('focus' in client) {
            await client.focus();
            if (taskId) {
              client.postMessage({
                type: 'DISCIPLINEX_NOTIF_ACTION',
                payload: { taskId, type, actionId, dateKey },
              });
            }
            return;
          }
        }
        if (self.clients.openWindow) {
          await self.clients.openWindow(targetUrl);
        }
      })
  );
});
