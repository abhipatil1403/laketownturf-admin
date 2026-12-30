// Data-only pushes let Android check the current account even in the background.
function scoped(uid, { token, notification, data = {} }) {
  if (!uid || !token) throw new Error('Missing notification recipient');
  return { token, android: { priority: 'high', ttl: 3600000 },
    data: { ...data, recipientUid: uid, title: notification.title, body: notification.body } };
}
function send(messaging, uid, message) {
  return messaging.send(scoped(uid, message));
}
module.exports = { scoped, send };
