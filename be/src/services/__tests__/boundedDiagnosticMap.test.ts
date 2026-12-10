import { BoundedDiagnosticMap } from '../boundedDiagnosticMap';
import { getDiagnosticGroupLimit, setDiagnosticGroupLimitProvider, DEFAULT_DIAGNOSTIC_GROUP_LIMIT } from '../../config/performanceReliabilityConfig';

afterEach(() => setDiagnosticGroupLimitProvider(() => DEFAULT_DIAGNOSTIC_GROUP_LIMIT));

it('evicts the least recently updated diagnostic group rather than a hot group', () => {
  const map = new BoundedDiagnosticMap<string, number>(() => 2);
  map.set('hot', 1).set('old', 1).set('hot', 2).set('new', 1);
  expect([...map.entries()]).toEqual([['hot', 2], ['new', 1]]);
});

it('keeps bounded defaults if configuration is unavailable or invalid', () => {
  setDiagnosticGroupLimitProvider(() => { throw new Error('unavailable'); });
  expect(getDiagnosticGroupLimit()).toBe(1000);
  setDiagnosticGroupLimitProvider(() => Number.POSITIVE_INFINITY);
  expect(getDiagnosticGroupLimit()).toBe(1000);
});
