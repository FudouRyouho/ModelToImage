import assert from 'node:assert/strict';
import { test } from 'node:test';
import reducer, {
  addNotification,
  removeNotification,
} from './NotificationsSlice';

void test('notifications are appended with their own id and removed by it', () => {
  let state = reducer(undefined, { type: 'init' });
  assert.deepEqual(state.notifications, []);
  for (const message of ['first', 'second']) {
    state = reducer(state, addNotification({ type: 'info', message }));
  }
  const [first, second] = state.notifications;
  assert.notEqual(first!.id, second!.id);

  state = reducer(state, removeNotification('unknown'));
  assert.equal(state.notifications.length, 2);
  state = reducer(state, removeNotification(first!.id));
  assert.deepEqual(state.notifications, [second]);
});
