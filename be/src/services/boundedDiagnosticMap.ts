import { getDiagnosticGroupLimit } from '../config/performanceReliabilityConfig.js';

/** Limits diagnostic cardinality; never use this for business records. */
export class BoundedDiagnosticMap<K, V> extends Map<K, V> {
  constructor(private readonly limit: () => number = getDiagnosticGroupLimit) {
    super();
  }

  trim(): void {
    const limit = this.limit();
    while (this.size > limit) {
      const oldest = this.keys().next();
      if (oldest.done) break;
      super.delete(oldest.value);
    }
  }

  override set(key: K, value: V): this {
    // Updating an existing group makes it recent without increasing cardinality.
    super.delete(key);
    super.set(key, value);
    this.trim();
    return this;
  }
}
