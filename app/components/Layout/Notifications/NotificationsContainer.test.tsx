import { configureStore } from '@reduxjs/toolkit';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import notifications, { addNotification } from '~/store/NotificationsSlice';
import NotificationsContainer from './NotificationsContainer';

const DURATION = 5000;
const FADE = 300;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const store = configureStore({ reducer: { notifications } });
  const add = (message: string) => {
    act(() => {
      store.dispatch(addNotification({ type: 'info', message }));
    });
  };
  const wait = (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };
  const messages = () =>
    store.getState().notifications.notifications.map((n) => n.message);
  render(
    <Provider store={store}>
      <NotificationsContainer />
    </Provider>,
  );
  return { add, wait, messages };
}

void test('a notification closes by itself after 5 seconds', () => {
  const { add, wait, messages } = setup();
  add('first');

  wait(DURATION - 1);
  expect(screen.queryByText('first')).not.toBeNull();
  wait(1 + FADE);
  expect(screen.queryByText('first')).toBeNull();
  expect(messages()).toEqual([]);
});

void test('a new notification does not restart the timer of the previous ones', () => {
  const { add, wait, messages } = setup();
  add('first');
  wait(3000);
  add('second');

  wait(DURATION - 3000 + FADE);
  expect(messages()).toEqual(['second']);
});

void test('hovering pauses the timer and leaving restarts the full duration', () => {
  const { add, wait, messages } = setup();
  add('first');
  wait(4000);
  fireEvent.mouseEnter(screen.getByRole('alert'));
  wait(DURATION * 2);
  expect(messages()).toEqual(['first']);

  fireEvent.mouseLeave(screen.getByRole('alert'));
  wait(DURATION - 1);
  expect(messages()).toEqual(['first']);
  wait(1 + FADE);
  expect(messages()).toEqual([]);
});

void test('the close button removes the notification right away', () => {
  const { add, wait, messages } = setup();
  add('first');

  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
  expect(screen.queryByText('first')).toBeNull();
  wait(FADE);
  expect(messages()).toEqual([]);
});
