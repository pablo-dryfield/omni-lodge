import { randomUUID } from 'node:crypto';
import { QueryDiagnosticsService } from '../queryDiagnosticsService';
import { setDiagnosticGroupLimitProvider, DEFAULT_DIAGNOSTIC_GROUP_LIMIT } from '../../config/performanceReliabilityConfig';

describe('SQL diagnostic memory retention', () => {
  afterEach(() => setDiagnosticGroupLimitProvider(() => DEFAULT_DIAGNOSTIC_GROUP_LIMIT));

  it('groups timed and untimed Sequelize queries independently of transaction IDs and values', () => {
    const service = new QueryDiagnosticsService();
    for (let i = 0; i < 5000; i += 1) {
      const prefix = i % 2 ? 'Executed' : 'Executing';
      service.recordQuery(`${prefix} (${randomUUID()}): SELECT * FROM bookings WHERE id = ${i};`, i % 7);
    }
    const snapshot = service.getSnapshot();
    expect(snapshot.retainedQueryGroups).toBe(1);
    expect(snapshot.topQueries).toHaveLength(1);
    expect(snapshot.topQueries[0]).toMatchObject({ label: 'SELECT * FROM', count: 5000 });
    expect(snapshot.topQueries[0].sampleSql).not.toContain('Executed');
    expect(snapshot.topQueries[0].sqlSnippet).not.toMatch(/[0-9a-f]{8}-/);
  });

  it('caps unique query shapes while retaining frequently updated groups', () => {
    setDiagnosticGroupLimitProvider(() => 100);
    const service = new QueryDiagnosticsService();
    const frequent = 'SELECT true AS frequently_updated;';
    for (let i = 0; i < 5000; i += 1) {
      service.recordQuery(`SELECT true AS shape_${String.fromCharCode(97 + i % 26)}_${String.fromCharCode(97 + Math.floor(i / 26) % 26)}_${String.fromCharCode(97 + Math.floor(i / 676))};`, 1);
      service.recordQuery(frequent, 10);
    }
    const snapshot = service.getSnapshot();
    expect(snapshot.totalCapturedSinceStart).toBe(10000);
    expect(snapshot.retainedQueryGroups).toBe(100);
    expect(snapshot.topQueries.some((q) => q.sampleSql === frequent && q.count === 5000)).toBe(true);
    setDiagnosticGroupLimitProvider(() => 150);
    expect(service.getSnapshot().maxRetainedQueryGroups).toBe(150);
  });

  it('does not retain oversized statement text or merge shapes differing past the snippet limit', () => {
    const service = new QueryDiagnosticsService();
    const common = `SELECT ${'very_long_column_name,'.repeat(2000)}`;
    service.recordQuery(`${common} ending_alpha`, 1);
    service.recordQuery(`${common} ending_beta`, 1);
    const snapshot = service.getSnapshot();
    expect(snapshot.retainedQueryGroups).toBe(2);
    for (const q of snapshot.topQueries) {
      expect(q.sampleSql.length).toBeLessThanOrEqual(8000);
      expect(q.sampleSqlSnippet.length).toBeLessThanOrEqual(500);
      expect(q.sqlSnippet.length).toBeLessThanOrEqual(320);
    }
  });

  it('trims existing groups after an administrator lowers the limit', () => {
    const service = new QueryDiagnosticsService();
    for (let i = 0; i < 200; i += 1) service.recordQuery(`SELECT true AS column_${String.fromCharCode(97 + i % 26)}_${String.fromCharCode(97 + Math.floor(i / 26))}`, 1);
    expect(service.getSnapshot().retainedQueryGroups).toBe(200);
    setDiagnosticGroupLimitProvider(() => 100);
    expect(service.getSnapshot().retainedQueryGroups).toBe(100);
  });
});
