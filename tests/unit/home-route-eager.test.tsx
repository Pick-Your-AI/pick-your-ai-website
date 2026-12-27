import { expect, it } from 'vitest';
import { routes } from '../../src/app/routes';

it('the home page renders from the entry bundle, without a lazy route chunk', () => {
  const index = routes[0]!.children!.find((route) => route.index);
  expect(index?.lazy).toBeUndefined();
  expect(index?.Component).toBeTypeOf('function');
});
